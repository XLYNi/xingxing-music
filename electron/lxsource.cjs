// 落雪（LX Music）聚合音源接入模块 —— Electron 主进程
// CCNET.js 是洛雪自定义音源格式脚本，需在 vm 沙箱里注入 globalThis.lx 宿主环境运行。
// 该脚本只提供「取播放链接(musicUrl)」，搜索 / 歌词 / 封面由本模块自行实现。
// 音源来自网络社区，可能失效或变动；仅为本地播放工具接入，请勿用于分发或商业用途。
const fs = require('fs')
const vm = require('vm')
const http = require('http')
const https = require('https')
const crypto = require('crypto')
const path = require('path')
const qqmusic = require('./qqmusic.cjs')

const SCRIPT_PATH = path.join(__dirname, 'lx', 'CCNET.js')

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

// ---------- 通用网络请求 ----------
// 响应体上限：音源接口正常只有几十 KB，给 32 MB 已经很宽松；
// 没有上限时一个恶意/异常响应就能把主进程内存吃满（vm 沙箱里的脚本可发起任意请求）
const MAX_BODY_BYTES = 32 * 1024 * 1024
function request(url, options = {}, callback) {
  if (typeof options === 'function') { callback = options; options = {} }
  const method = (options.method || 'GET').toUpperCase()
  const headers = Object.assign({}, options.headers || {})
  let body = options.body
  if (options.form) {
    body = new URLSearchParams(options.form).toString()
    headers['content-type'] = 'application/x-www-form-urlencoded'
  } else if (body && typeof body === 'object') {
    body = JSON.stringify(body)
    headers['content-type'] = headers['content-type'] || 'application/json'
  }
  if (!headers['user-agent']) headers['user-agent'] = UA
  const mod = String(url).startsWith('https:') ? https : http
  // 永远校验证书。此前遇到证书错误会"对这一次请求降级 insecure 重放"——
  // 那等于在任何证书告警时把整条链路交给中间人，而这些响应还会进 vm 执行。宁可失败。
  const req = mod.request(url, {
    method, headers,
    ...(mod === https ? { rejectUnauthorized: true } : {}),
  }, (res) => {
    const chunks = []
    let total = 0
    let over = false
    res.on('data', (c) => {
      if (over) return
      total += c.length
      if (total > MAX_BODY_BYTES) {
        over = true
        try { res.destroy() } catch (_) {}
        try { callback(new Error('响应体过大（超过 ' + (MAX_BODY_BYTES >> 20) + ' MB）'), { body: undefined }, undefined) } catch (_) {}
        return
      }
      chunks.push(c)
    })
    res.on('end', () => {
      if (over) return
      const buf = Buffer.concat(chunks)
      const text = buf.toString('utf8')
      // 优先尝试 JSON 解析（很多接口 content-type 不是 json 但返回 JSON）
      let parsed
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
      const resp = {
        body: parsed,
        statusCode: res.statusCode,
        status: res.statusCode,
        headers: res.headers,
      }
      try { callback(null, resp, parsed) } catch (e) { callback(e, resp, parsed) }
    })
  })
  req.on('error', (err) => {
    const code = String((err && err.code) || '') + ' ' + String((err && err.message) || '')
    const isCertErr = /CERT|UNABLE_TO_VERIFY|SELF_SIGNED|ALTNAME|ISSUER|certificate/i.test(code)
    if (mod === https && isCertErr) {
      err.message = `TLS 证书校验失败（已拒绝不安全重放）：${err.message}`
    }
    try { callback(err, { body: undefined }, undefined) } catch {}
  })
  if (options.timeout) req.setTimeout(options.timeout, () => req.destroy(new Error('timeout')))
  if (body) req.write(body)
  req.end()
  return () => req.destroy()
}

function requestAsync(url, options = {}) {
  return new Promise((resolve, reject) => {
    request(url, options, (err, resp, body) => {
      if (err) return reject(err)
      resolve({ resp, body })
    })
  })
}

// ---------- 沙箱宿主环境 ----------
let enginePromise = null
let isolatedBroken = false

/* 首选：把 2.26MB 的第三方音源脚本放进 Electron utilityProcess 跑。
   子进程没有主进程的窗口/IPC 权限；即便脚本被替换，最坏也只影响这个子进程。
   子进程起不来/中途崩了，自动退回主进程 vm（功能不断，只是隔离级别降级）。 */
function createIsolatedEngine() {
  return new Promise((resolve, reject) => {
    let child
    try {
      const { utilityProcess } = require('electron')
      child = utilityProcess.fork(path.join(__dirname, 'lx-engine-worker.cjs'), [], { serviceName: 'lx-engine' })
    } catch (err) {
      reject(err)
      return
    }
    let ready = false
    let seq = 0
    let dead = false
    const pending = new Map()
    const failPending = (err) => {
      for (const [, entry] of pending) {
        clearTimeout(entry.timer)
        entry.reject(err)
      }
      pending.clear()
    }
    const initTimer = setTimeout(() => {
      if (ready) return
      dead = true
      try { child.kill() } catch (_) {}
      reject(new Error('音源子进程初始化超时'))
    }, 30000)
    child.on('message', (msg) => {
      if (!msg || typeof msg !== 'object') return
      if (msg.type === 'ready') {
        if (ready) return
        ready = true
        clearTimeout(initTimer)
        resolve({
          platforms: msg.platforms || [],
          call(source, action, info) {
            return new Promise((res, rej) => {
              if (dead) { rej(new Error('音源子进程已退出')); return }
              const id = ++seq
              const timer = setTimeout(() => {
                if (pending.delete(id)) res({ ok: false, msg: '音源调用超时（30s）' })
              }, 30000)
              pending.set(id, { resolve: res, reject: rej, timer })
              try { child.postMessage({ type: 'call', id, source, action, info }) }
              catch (err) { clearTimeout(timer); pending.delete(id); rej(err) }
            })
          },
        })
        return
      }
      if (msg.type === 'init-error') {
        dead = true
        clearTimeout(initTimer)
        reject(new Error(msg.msg || '音源子进程初始化失败'))
        return
      }
      if (msg.type === 'result') {
        const entry = pending.get(msg.id)
        if (!entry) return
        pending.delete(msg.id)
        clearTimeout(entry.timer)
        entry.resolve({ ok: !!msg.ok, data: msg.data, msg: msg.msg })
      }
    })
    child.on('exit', () => {
      dead = true
      clearTimeout(initTimer)
      isolatedBroken = true
      enginePromise = null
      if (!ready) reject(new Error('音源子进程启动后退出'))
      failPending(new Error('音源子进程已退出'))
    })
    try { child.postMessage({ type: 'init', scriptPath: SCRIPT_PATH }) }
    catch (err) { dead = true; clearTimeout(initTimer); reject(err) }
  })
}

async function createVmEngine() {
  // 音源脚本 2.26MB，同步读到主进程会把窗口卡一下（这是本项目最大的一次同步 I/O）
  const script = await fs.promises.readFile(SCRIPT_PATH, 'utf8')
  const sources = {}
  const handlers = {}

  const head = script.slice(0, 800)
  const info = {}
  for (const key of ['name', 'description', 'version', 'author', 'homepage']) {
    const m = head.match(new RegExp('@' + key + '\\s+(.+)'))
    info[key] = m ? m[1].trim() : ''
  }
  info.rawScript = script

  // 静默 console：音源脚本会打印大量调试日志，全部吞掉
  const quietConsole = {
    log() {}, info() {}, warn() {}, error() {}, debug() {},
    group() {}, groupEnd() {}, trace() {}, table() {}, dir() {},
  }

  const lx = {
    version: '2.11.0',
    env: 'desktop',
    currentScriptInfo: info,
    EVENT_NAMES: new Proxy({}, { get: (_t, k) => String(k) }),
    utils: { buffer: Buffer, crypto },
    on(event, handler) {
      if (!handlers[event]) handlers[event] = []
      handlers[event].push(handler)
    },
    send(event, datas) {
      if (event === 'inited') {
        Object.assign(sources, (datas && datas.sources) || {})
      }
      // updateAlert / 其他事件忽略
    },
    request,
  }

  const sandbox = {
    console: quietConsole,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Buffer, URL, URLSearchParams, TextEncoder, TextDecoder,
    Date, Promise, Error, JSON, Math, Map, Set, RegExp,
    encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN,
    lx,
  }
  sandbox.globalThis = sandbox
  sandbox.window = sandbox
  sandbox.self = sandbox

  // 关掉沙箱里的 eval / new Function / wasm 编译：这是 vm 沙箱最容易被拿去
  // 拿到宿主 realm 的一条路，CCNET.js 正常逻辑不需要动态生成代码。
  // （vm 仍不是完整安全边界，但先把最直接的一类逃逸通道堵上，见下方注释。）
  vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
  // 注意：vm 不是安全边界。CCNET.js 是第三方 2.2 MB 一体脚本，沙箱里给了 Buffer/crypto/request，
  // 这里做的是"误伤隔离 + 堵动态代码生成"，不是"防恶意"。
  // 真正的边界应是把这段放到 utilityProcess / 独立子进程里跑（后续可单独做，不影响功能）。
  vm.runInContext(script, sandbox, { timeout: 25000, filename: 'CCNET.js' })

  const reqHandler = (handlers.request || [])[0]
  if (typeof reqHandler !== 'function') throw new Error('音源脚本未注册 request 处理器')
  const available = Object.keys(sources)
  if (!available.length) throw new Error('音源脚本未声明任何可用平台')

  return {
    platforms: available.filter((k) => k !== 'local'),
    call(source, action, info) {
      return Promise.resolve()
        .then(() => reqHandler({ source, action, info }))
        .then((data) => ({ ok: true, data }))
        .catch((e) => ({ ok: false, msg: (e && e.message) || String(e) }))
    },
  }
}

function getEngine() {
  if (!enginePromise) {
    enginePromise = isolatedBroken
      ? createVmEngine()
      : createIsolatedEngine().catch((err) => {
        console.warn('[lxsource] 音源子进程不可用，退回主进程 vm：', err && (err.message || err))
        isolatedBroken = true
        return createVmEngine()
      })
    // P1-13 / P0-10：初始化失败时清空缓存，允许下次调用重试，避免一次失败整个会话不可用
    enginePromise.catch(() => { enginePromise = null })
  }
  return enginePromise
}

// ---------- 搜索：构造各平台 musicInfo ----------
// tx 需 songmid；wy 需 id；kg 需 hash；kw 需 id；mg 需 copyrightId
// 各平台单次搜索的硬上限（实测）：QQ n>50 直接返回空、酷狗 pagesize 上限 30、酷我 rn 30。
// 聚合歌单要"有多少接多少"，只能分页累加，不能把单次 count 调大。
const SEARCH_PAGE_SIZE = { tx: 50, wy: 50, kw: 30, kg: 30 }
// 聚合类歌单每个热词最多翻多少页（安全边界，防止无限翻页拖垮加载）。
// 5 页 ≈ QQ 250 / 酷狗 150 / 酷我 150 首每热词，多热词聚合去重后已足够丰富。
const LX_SEARCH_MAX_PAGES = 5

async function searchTx(keyword, page = 1) {
  const url =
    'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' +
    encodeURIComponent(keyword) + `&format=json&n=${SEARCH_PAGE_SIZE.tx}&p=${page}`
  const { body } = await requestAsync(url)
  const list = body?.data?.song?.list || []
  return list.map((s) => ({
    mid: s.songmid,
    title: s.songname,
    artist: (s.singer || []).map((x) => x.name).join(' / '),
    album: s.albumname,
    duration: s.interval || 0,
    image: `https://y.qq.com/music/photo_new/T002R300x300M000${s.albummid}.jpg?max_age=2592000`,
    platform: 'tx',
    musicInfo: {
      id: s.songmid, songmid: s.songmid, name: s.songname,
      singer: (s.singer || []).map((x) => x.name).join(' / '),
      album: s.albumname, albummid: s.albummid,
    },
  }))
}

async function searchWy(keyword, page = 1) {
  const size = SEARCH_PAGE_SIZE.wy
  const url =
    'https://music.163.com/api/search/get/web?s=' +
    encodeURIComponent(keyword) + `&type=1&offset=${(page - 1) * size}&limit=${size}`
  const { body } = await requestAsync(url, { headers: { Referer: 'https://music.163.com/' } })
  const songs = body?.result?.songs || []
  return songs.map((s) => ({
    mid: String(s.id),
    title: s.name,
    artist: (s.artists || s.ar || []).map((x) => x.name).join(' / '),
    album: s.album?.name || '',
    duration: Math.round((s.duration || 0) / 1000),
    image: s.album?.picUrl || s.album?.blurPicUrl || '',
    platform: 'wy',
    musicInfo: {
      id: String(s.id), name: s.name,
      singer: (s.artists || s.ar || []).map((x) => x.name).join(' / '),
      album: s.album?.name || '',
    },
  }))
}

// 酷我/酷狗接口把字段里的符号做了 JSON 转义直接返回（"周杰伦\u0026五月天"，有时还会是
// 双重转义 "\\u0026"），当普通字符串用就会原样显示成 \u0026。这里把整串反斜杠 + uXXXX
// 一起还原成真实字符（&、<、> 等）。
const unescapeUnicode = (v) => (typeof v === 'string'
  ? v.replace(/\\+u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  : v)

async function searchKw(keyword, page = 1) {
  const url =
    'http://search.kuwo.cn/r.s?all=' + encodeURIComponent(keyword) +
    `&ft=music&itemset=web_2013&client=kt&pn=${page - 1}&rn=${SEARCH_PAGE_SIZE.kw}&rformat=json&encoding=utf8`
  const { body } = await requestAsync(url)
  // 酷我返回单引号字面量，转成合法 JSON
  let json = body
  if (typeof body === 'string') {
    try {
      json = JSON.parse(
        // 故意匹配控制字符：接口偶尔回带 \x00-\x1F 的脏字符，直接 JSON.parse 会失败
        // eslint-disable-next-line no-control-regex
        body.replace(/'/g, '"').replace(/[\x00-\x1F]/g, '')
      )
    } catch { json = {} }
  }
  let list = json?.abslist
  if (!list) return []
  if (!Array.isArray(list)) list = [list]
  return list.map((s) => ({
    mid: String(s.MUSICRID || s.SONGID || ''),
    title: unescapeUnicode(s.SONGNAME) || '',
    artist: unescapeUnicode(s.ARTIST) || '',
    album: unescapeUnicode(s.ALBUM) || '',
    duration: Number(s.DURATION || 0),
    image: s.ARTISTPIC || '',
    platform: 'kw',
    musicInfo: {
      id: String(s.MUSICRID || s.SONGID || ''), rid: String(s.MUSICRID || ''),
      name: unescapeUnicode(s.SONGNAME) || '', singer: unescapeUnicode(s.ARTIST) || '',
      album: unescapeUnicode(s.ALBUM) || '',
    },
  }))
}

async function searchKg(keyword, page = 1) {
  const url =
    'https://mobilecdn.kugou.com/api/v3/search/song?keyword=' +
    encodeURIComponent(keyword) + `&page=${page}&pagesize=${SEARCH_PAGE_SIZE.kg}&format=json`
  const { body } = await requestAsync(url)
  const list = body?.data?.info || []
  return list.map((s) => ({
    mid: s.hash || '',
    title: unescapeUnicode(s.songname || s.song_name) || '',
    artist: unescapeUnicode(s.singername) || '',
    album: unescapeUnicode(s.albumname) || '',
    duration: Number(s.duration || 0),
    image: '',
    platform: 'kg',
    musicInfo: {
      hash: s.hash || '', name: unescapeUnicode(s.songname || s.song_name) || '',
      singer: unescapeUnicode(s.singername) || '', album: unescapeUnicode(s.albumname) || '',
    },
  }))
}

const SEARCHERS = { tx: searchTx, wy: searchWy, kw: searchKw, kg: searchKg }

async function search(keyword, platform, count) {
  // 用户手动搜索：单页即可，按 count 取（count 上限即单页大小）。未指定平台则并行搜全部。
  const keys = platform && SEARCHERS[platform] ? [platform] : Object.keys(SEARCHERS)
  const results = await Promise.all(
    keys.map((k) => SEARCHERS[k](keyword, 1).catch(() => []))
  )
  return results.flat().filter(Boolean).slice(0, Math.max(1, count || 20))
}

// 聚合歌单专用：分页拉全直到拿够 want、某页空、或达到安全页数上限。
// platform 为空时并行拉全部平台后合并（主题歌单/热度推荐跨平台用）。
async function searchAllOne(keyword, platform, want) {
  const fetcher = SEARCHERS[platform]
  if (!fetcher) return []
  const out = []
  const size = SEARCH_PAGE_SIZE[platform] || 30
  const target = Math.max(1, want || 200)
  const pages = Math.min(LX_SEARCH_MAX_PAGES, Math.ceil(target / size))
  let emptyStreak = 0
  for (let page = 1; page <= pages && out.length < target; page++) {
    let list = []
    try {
      list = await fetcher(keyword, page)
    } catch (_) { emptyStreak += 1; if (emptyStreak >= 2) break; continue }
    if (!list.length) { emptyStreak += 1; if (emptyStreak >= 2) break; continue }
    emptyStreak = 0
    out.push(...list)
    if (list.length < size) break // 不满一页 = 该词结果已到尽头
  }
  return out.slice(0, target)
}

async function searchAll(keyword, platform, want) {
  const keys = platform && SEARCHERS[platform] ? [platform] : Object.keys(SEARCHERS)
  const groups = await Promise.all(keys.map((k) => searchAllOne(keyword, k, want).catch(() => [])))
  return groups.flat().filter(Boolean)
}

// ---------- 取播放链接 ----------
// QQ 平台：落雪自定义音源的第三方代理经常超时/失效，改用本项目自带的官方 vkey 链路，稳定得多。
async function getPlayUrl(track) {
  const platform = track.platform || 'tx'
  if (platform === 'tx') {
    const mid = track.musicInfo?.songmid || track.musicInfo?.id || track.mid
    if (mid) {
      try {
        const res = await qqmusic.getPlayUrl(mid)
        if (res?.ok && res.url) return { ok: true, url: res.url }
      } catch { /* 官方链路失败则回落到音源脚本 */ }
    }
  }
  const engine = await getEngine()
  if (!engine.platforms.includes(platform)) {
    return { ok: false, msg: `音源脚本不支持平台 ${platform}` }
  }
  const res = await engine.call(platform, 'musicUrl', {
    type: (track.quality || '128k'),
    musicInfo: track.musicInfo || {},
  })
  if (!res.ok) return { ok: false, msg: res.msg }
  const url = typeof res.data === 'string' ? res.data : (res.data?.url || '')
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, msg: '音源未返回有效播放链接' }
  }
  return { ok: true, url }
}

// ---------- 取歌词 ----------
// 腾讯：直接复用 QQ 官方歌词接口；网易：官方歌词接口；
// 酷我 / 酷狗：原生接口失效或返回加密内容，统一用「歌名+歌手」搜索 QQ 库兜底。
async function neteaseLyricById(id) {
  const { body } = await requestAsync(
    'https://music.163.com/api/song/lyric?id=' + encodeURIComponent(id) + '&lv=1&kv=1&tv=-1',
    { headers: { Referer: 'https://music.163.com/' }, timeout: 12000 }
  )
  if (!body?.lrc?.lyric) return null
  return { lyric: body.lrc.lyric, trans: body.tlyric?.lyric || '' }
}

function cleanQuery(title, artist) {
  const clean = String(title || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/[（(]([^）)]*)[）)]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return [artist, clean].filter(Boolean).join(' ')
}

async function searchLyricFallback(title, artist) {
  const q = cleanQuery(title, artist)
  if (!q) return null
  const list = await qqmusic.search(q, 1, 5)
  const hit = list?.[0]
  if (!hit?.mid) return null
  const lyric = await qqmusic.getLyric(hit.mid)
  return lyric?.lyric ? lyric : null
}

async function getLyric(track) {
  const platform = track.platform || 'tx'
  const info = track.musicInfo || {}
  // 腾讯：mid 即 songmid
  if (platform === 'tx') {
    const mid = info.songmid || info.id || track.mid
    if (mid) {
      try {
        const lyric = await qqmusic.getLyric(mid)
        if (lyric?.lyric) return { ok: true, ...lyric }
      } catch { /* 回落兜底 */ }
    }
  }
  // 网易：音乐 id
  if (platform === 'wy') {
    const id = info.id || track.mid
    if (id) {
      try {
        const lyric = await neteaseLyricById(id)
        if (lyric) return { ok: true, ...lyric }
      } catch { /* 回落兜底 */ }
    }
  }
  // 酷我 / 酷狗 及上述失败情况：按歌名+歌手兜底
  try {
    const lyric = await searchLyricFallback(track.title || info.name, track.artist || info.singer)
    if (lyric) return { ok: true, ...lyric }
  } catch (e) {
    return { ok: false, msg: e.message || '未找到歌词' }
  }
  return { ok: false, msg: '未找到歌词' }
}

// ---------- 真实榜单：网易 toplist + 酷狗 rank ----------
// CCNET.js 音源脚本只提供 musicUrl（取播放地址），本身没有任何歌单 / 榜单接口。
// 这里改为直接访问网易 / 酷狗各自的公开榜单 API 拿到榜单曲目，
// 再把每首歌构造成落雪可播的 track（platform + musicInfo），交给现有音源解析播放地址。
// 榜单数据来自各平台官方公开接口，文案在渲染层如实标注来源平台。
// 不再按固定数量截断：榜单真实有多少首就接入多少首（如网易热歌榜 200、酷狗 TOP500 500）。
// 仅保留一个宽松的绝对安全上限，防止接口异常返回超大数组撑爆内存 / 卡死渲染。
const LX_BOARD_HARD_CAP = 1000

function normalizeWyTrack(t) {
  if (!t) return null
  const id = String(t.id || '')
  if (!id) return null
  const name = t.name || ''
  const artists = (t.artists || t.ar || []).map((a) => a.name).filter(Boolean).join(' / ')
  const pic = t.album?.picUrl || t.al?.picUrl || ''
  return {
    platform: 'wy', mid: id, title: name, artist: artists, image: pic,
    duration: Math.round((t.duration || 0) / 1000),
    musicInfo: { id, name, singer: artists },
  }
}

function normalizeKgTrack(s) {
  if (!s) return null
  const hash = s.hash || s['320hash'] || s.sqhash || ''
  if (!hash) return null
  const name = s.songname || s.song_name || ''
  const artists = (s.authors || []).map((a) => a.author_name || a.name).filter(Boolean).join(' / ')
  const cover = String(s.album_sizable_cover || '').replace('{size}', '300')
  return {
    platform: 'kg', mid: hash, title: name, artist: artists, image: cover,
    duration: Number(s.duration || 0),
    musicInfo: { hash, name, singer: artists, album_id: s.album_id },
  }
}

async function fetchJsonRetry(url, options, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      const { body } = await requestAsync(url, options)
      if (body && typeof body === 'object') return body
    } catch (_) {}
    if (i < retries) await new Promise((r) => setTimeout(r, 250))
  }
  return null
}

async function neteaseBoards() {
  const listBody = await fetchJsonRetry('https://music.163.com/api/toplist', { headers: { Referer: 'https://music.163.com/' }, timeout: 10000 })
  const list = listBody?.list || []
  // 官方前 4 张：飙升榜 / 新歌榜 / 原创榜 / 热歌榜
  const picks = list.filter((b) => b?.id && b?.name).slice(0, 4)
  const boards = await Promise.all(picks.map(async (b) => {
    const detail = await fetchJsonRetry('https://music.163.com/api/v3/playlist/detail?id=' + encodeURIComponent(b.id), { headers: { Referer: 'https://music.163.com/' }, timeout: 10000 })
    const playlist = detail?.playlist || {}
    // playlist.tracks 通常只有 10 首，完整曲目在 trackIds（热歌榜可达 200）。
    // 用 song/detail 批量按 id 补全：按真实 trackIds 全量补全，不设固定上限。
    // 接口对单次请求体大小敏感，分批 100 个 id 请求后合并，保证 200 首也能拿全。
    let raw = playlist.tracks || []
    const ids = (playlist.trackIds || []).map((x) => x.id).filter(Boolean).slice(0, LX_BOARD_HARD_CAP)
    if (ids.length > raw.length) {
      try {
        const all = []
        for (let i = 0; i < ids.length; i += 100) {
          const chunk = ids.slice(i, i + 100)
          const c = encodeURIComponent(JSON.stringify(chunk.map((id) => ({ id }))))
          const full = await fetchJsonRetry('https://music.163.com/api/v3/song/detail', {
            method: 'POST',
            body: 'c=' + c,
            headers: { Referer: 'https://music.163.com/', 'content-type': 'application/x-www-form-urlencoded' },
            timeout: 10000,
          })
          if ((full?.songs || []).length) all.push(...full.songs)
        }
        if (all.length) raw = all
      } catch (_) { /* 补全失败则保留原始 tracks */ }
    }
    const tracks = raw.slice(0, LX_BOARD_HARD_CAP).map(normalizeWyTrack).filter(Boolean)
    return { id: 'wy-' + b.id, name: b.name, platform: 'wy', sub: b.updateFrequency || '网易云音乐官方榜单', tracks }
  }))
  return boards.filter((b) => b.tracks.length)
}

async function kugouBoards() {
  const listBody = await fetchJsonRetry('http://mobilecdnbj.kugou.com/api/v3/rank/list?version=9108', { timeout: 10000 }, 3)
  let infos = listBody?.data?.info || []
  // rank/list 偶发返回空，兜底用经典 rankid（TOP500 / 飙升榜）
  if (!infos.length) infos = [{ rankid: 8888, rankname: 'TOP500' }, { rankid: 6666, rankname: '飙升榜' }]
  const picks = infos.filter((b) => b?.rankid && b?.rankname).slice(0, 4)
  const boards = await Promise.all(picks.map(async (b) => {
    // 先取一页拿到榜单真实 total，再按 total 拉全（如 TOP500=500），不按固定数量截断。
    const first = await fetchJsonRetry('http://mobilecdnbj.kugou.com/api/v3/rank/song?rankid=' + encodeURIComponent(b.rankid) + '&page=1&pagesize=100&version=9108', { timeout: 10000 }, 3)
    const total = Math.min(Number(first?.data?.total) || 0, LX_BOARD_HARD_CAP)
    let info = first?.data?.info || []
    if (total > info.length) {
      // pagesize 直接给到 total（实测酷狗可一次返回 500 首），避免多次翻页。
      const full = await fetchJsonRetry('http://mobilecdnbj.kugou.com/api/v3/rank/song?rankid=' + encodeURIComponent(b.rankid) + '&page=1&pagesize=' + total + '&version=9108', { timeout: 15000 }, 3)
      if ((full?.data?.info || []).length >= info.length) info = full.data.info
    }
    const tracks = info.slice(0, LX_BOARD_HARD_CAP).map(normalizeKgTrack).filter(Boolean)
    return { id: 'kg-' + b.rankid, name: b.rankname, platform: 'kg', sub: '酷狗音乐官方榜单', tracks }
  }))
  return boards.filter((b) => b.tracks.length)
}

// QQ 音乐官方榜单：c.y.qq.com 的 toplist CGI 实测可用（24 个有效榜，字段与搜索一致）。
// 曲目带 songmid，交给 getPlayUrl 的 QQ 官方 vkey 链路解析，播放稳定。
function normalizeTxBoardSong(s) {
  if (!s) return null
  const mid = s.songmid || s.strMediaMid || ''
  if (!mid) return null
  const name = s.songname || s.songorig || ''
  const artists = (s.singer || []).map((a) => a.name).filter(Boolean).join(' / ')
  const albummid = s.albummid || ''
  return {
    platform: 'tx', mid, title: name, artist: artists,
    image: albummid ? `https://y.qq.com/music/photo_new/T002R300x300M000${albummid}.jpg?max_age=2592000` : '',
    duration: Number(s.interval || 0),
    musicInfo: { id: mid, songmid: mid, name, singer: artists, album: s.albumname || '', albummid },
  }
}

// 选取曲目质量高、覆盖面广的官方榜（排除 MV 榜 0 首 / 有声榜等非音乐榜）。
// name 以榜单详情 topinfo.ListName 为准，fallback 仅作详情偶发失败时的兜底。
const QQ_BOARD_PICKS = [
  { id: 26, fallback: 'QQ 热歌榜' },
  { id: 4, fallback: 'QQ 流行指数榜' },
  { id: 27, fallback: 'QQ 新歌榜' },
  { id: 62, fallback: 'QQ 飙升榜' },
  { id: 60, fallback: 'QQ 抖音热歌榜' },
  { id: 28, fallback: 'QQ 网络歌曲榜' },
  { id: 63, fallback: 'QQ DJ 舞曲榜' },
  { id: 65, fallback: 'QQ 国风热歌榜' },
  { id: 29, fallback: 'QQ 影视金曲榜' },
  { id: 64, fallback: 'QQ 综艺新歌榜' },
  { id: 36, fallback: 'QQ K 歌金曲榜' },
  { id: 5, fallback: 'QQ 内地榜' },
  { id: 58, fallback: 'QQ 说唱榜' },
  { id: 57, fallback: 'QQ 电音榜' },
  { id: 3, fallback: 'QQ 欧美榜' },
  { id: 78, fallback: 'QQ 国乐榜' },
]

async function qqBoards() {
  const boards = await Promise.all(QQ_BOARD_PICKS.map(async (p) => {
    const d = await fetchJsonRetry(
      'https://c.y.qq.com/v8/fcg-bin/fcg_v8_toplist_cp.fcg?topid=' + p.id +
      '&format=json&inCharset=utf-8&outCharset=utf-8',
      { timeout: 10000 }
    )
    const name = d?.topinfo?.ListName || p.fallback
    const tracks = (d?.songlist || [])
      .map((x) => normalizeTxBoardSong(x && x.data))
      .filter(Boolean)
      .slice(0, LX_BOARD_HARD_CAP)
    return { id: 'tx-' + p.id, name, platform: 'tx', sub: 'QQ 音乐官方榜单', tracks }
  }))
  return boards.filter((b) => b.tracks.length)
}

// 酷我官方榜单接口需 CSRF token，实测页面拿不到 cookie、移动端 403，改用官方搜索的多组主题热词聚合。
// 曲目来自酷我官方搜索接口、由落雪音源解析播放，文案标注为搜索热度（非官方榜单）。
// id 需带主题后缀，避免多张酷我榜 id 冲突（contextLists / 去重 key 都依赖 board.id）。
async function aggregationBoard(platform, name, words, sub, idSuffix) {
  // 每个热词分页拉全（searchAll），聚合去重后全部接入，不设数量上限。
  const results = await Promise.all(words.map((w) => searchAll(w, platform, 250).catch(() => [])))
  const freq = new Map()
  const order = []
  for (const list of results) {
    for (const item of list) {
      if (item.platform !== platform) continue
      const key = item.mid || item.title
      if (!freq.has(key)) { freq.set(key, { item, n: 0 }); order.push(key) }
      freq.get(key).n += 1
    }
  }
  const tracks = order.map((k) => freq.get(k)).sort((a, b) => b.n - a.n).map((x) => x.item)
  return { id: platform + '-' + (idSuffix || 'hot'), name, platform, sub, tracks }
}

// 酷我：官方榜接口不可用，用多组主题热词各聚合成一张歌单，id 用主题名拼音避免冲突。
const KW_THEMES = [
  { suffix: 'hot', name: '酷我热歌榜', words: ['热门', '流行', '经典', '网络'] },
  { suffix: 'douyin', name: '酷我抖音榜', words: ['抖音', '短视频', '神曲', '网红'] },
  { suffix: 'oldies', name: '酷我怀旧榜', words: ['怀旧', '经典老歌', '80后', '90后'] },
  { suffix: 'love', name: '酷我情歌榜', words: ['情歌', '伤感', '恋爱', '失恋'] },
  { suffix: 'dj', name: '酷我 DJ 榜', words: ['dj', '舞曲', '嗨曲', '重低音'] },
]

async function kwBoards() {
  const boards = await Promise.all(KW_THEMES.map((t) =>
    aggregationBoard('kw', t.name, t.words, '酷我音乐 · 搜索热度（非官方榜单）', t.suffix).catch(() => null)
  ))
  return boards.filter((b) => b && b.tracks && b.tracks.length)
}

async function getToplist() {
  // 网易 / 酷狗 / QQ：官方榜单 API；酷我：官方搜索多主题热度聚合。
  // 咪咕官方榜单与搜索接口均已失效（取播放地址可用但无歌曲列表来源），暂不接入。
  const [wy, kg, tx, kw] = await Promise.all([
    neteaseBoards().catch(() => []),
    kugouBoards().catch(() => []),
    qqBoards().catch(() => []),
    kwBoards().catch(() => []),
  ])
  const boards = [...wy, ...kg, ...tx, ...kw]
  return { ok: boards.length > 0, boards, msg: boards.length ? '' : '榜单暂时无法加载' }
}

// ---------- IPC ----------
// M-09：聚合拉全搜索的短期缓存。热度推荐与多个主题歌单存在重叠热词（"抖音""流行"等），
// 首屏会重复分页拉全同样内容（400+ 请求）。按 keyword|platform|count 缓存进行中的 Promise
// 与近期结果（TTL 3 分钟），重叠词只拉一次；不改变"有多少接多少"的结果口径。
const searchCache = new Map()
const SEARCH_CACHE_TTL = 3 * 60 * 1000
function cachedSearchAll(keyword, platform, count) {
  const key = 'all|' + keyword + '|' + (platform || '') + '|' + count
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.t < SEARCH_CACHE_TTL) return hit.p
  const p = searchAll(keyword, platform, count).then((list) => {
    searchCache.set(key, { t: Date.now(), p: Promise.resolve(list) })
    return list
  }).catch((e) => { searchCache.delete(key); throw e })
  searchCache.set(key, { t: Date.now(), p })
  return p
}
function register(ipcMain) {
  ipcMain.handle('lx-search', async (_e, { keyword, platform, count, all }) => {
    try {
      // all=true：聚合歌单用，分页拉全（有多少接多少，重叠词走缓存去重）；否则普通单页搜索。
      const list = all
        ? await cachedSearchAll(keyword, platform, count || 250)
        : await search(keyword, platform, count || 20)
      return { ok: true, list, platforms: (await getEngine()).platforms }
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
  ipcMain.handle('lx-playurl', async (_e, track) => {
    try {
      return await getPlayUrl(track)
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
  ipcMain.handle('lx-lyric', async (_e, track) => {
    try {
      return await getLyric(track)
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
  ipcMain.handle('lx-platforms', async () => {
    try {
      return { ok: true, platforms: (await getEngine()).platforms }
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
  ipcMain.handle('lx-toplist', async () => {
    try {
      return await getToplist()
    } catch (err) {
      return { ok: false, msg: err.message || String(err), boards: [] }
    }
  })
}

module.exports = { register, search, searchAll, getPlayUrl, getLyric, getEngine, getToplist }
