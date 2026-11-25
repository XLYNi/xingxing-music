// QQ 音乐音源模块（Electron 主进程）
// Cookie 从项目根目录的 qq-cookie.txt 读取，纯本地、不写入源码。
const https = require('https')
const fs = require('fs')
const path = require('path')
const { dataFile } = require('./data-path.cjs')

const COOKIE_PATH = dataFile('qq-cookie.txt')
const PKG_PATH = path.join(__dirname, '..', 'node_modules', 'qqmusic-api-enhanced', 'main.js')

// 复用了登录模块的 ESM 包（推荐/歌单接口），动态 import 保持单例
let apiPromise = null
function getApi() {
  if (!apiPromise) apiPromise = import('file://' + PKG_PATH.replace(/\\/g, '/'))
  return apiPromise
}

// 把 qqmusic-api-enhanced 的歌曲对象映射为前端统一结构
function mapSong(s) {
  const info = s.data || s
  const singer = info.singer || info.singers || []
  const mid = info.mid || s.mid
  return {
    mid,
    title: info.name || info.title || '',
    artist: Array.isArray(singer) ? singer.map((x) => x.name).join(' / ') : (singer?.name || ''),
    album: info.album?.name || '',
    duration: info.interval || 0,
    image: info.album?.mid
      ? `https://y.qq.com/music/photo_new/T002R300x300M000${info.album.mid}.jpg?max_age=2592000`
      : '',
  }
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

// M-16：去掉 cachedCookie 死变量——Cookie 需在扫码登录后实时更新，本就每次读盘，
// 缓存变量赋值后从未被读取，删除以保持代码清晰。
function getCookie() {
  try {
    const raw = fs.readFileSync(COOKIE_PATH, 'utf-8').trim()
    return raw.replace(/^cookie\s*[:：]\s*/i, '').trim()
  } catch {
    return ''
  }
}

// P0-06：从 Cookie 解析真实 uin，并计算 g_tk，让扫码登录对取流链路真正生效
function cookieUin() {
  const m = /(?:^|;\s*)uin=(\d+)/.exec(getCookie())
  return m ? m[1] : '0'
}
function gtk() {
  const m = /(?:^|;\s*)p_skey=([^;]+)/.exec(getCookie())
  let hash = 5381
  if (m) for (const c of m[1]) hash += (hash << 5) + c.charCodeAt(0)
  return hash & 0x7fffffff
}

function request(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method,
        headers: {
          'User-Agent': UA,
          Referer: 'https://y.qq.com/',
          ...headers,
        },
      },
      (res) => {
        let data = ''
        res.on('data', (c) => (data += c))
        res.on('end', () => {
          try {
            resolve(JSON.parse(data))
          } catch {
            resolve({ _raw: data.slice(0, 200), _status: res.statusCode })
          }
        })
      }
    )
    req.on('error', reject)
    req.setTimeout(12000, () => {
      req.destroy()
      reject(new Error('请求超时'))
    })
    if (body) req.write(body)
    req.end()
  })
}

// 搜索歌曲：返回 [{ mid, title, artist, album, duration, image }]
async function search(keyword, page = 1, count = 20) {
  const url =
    'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' +
    encodeURIComponent(keyword) +
    `&format=json&n=${count}&p=${page}`
  const json = await request(url)
  const list = json?.data?.song?.list || []
  return list.map((s) => ({
    mid: s.songmid,
    title: s.songname,
    artist: (s.singer || []).map((x) => x.name).join(' / '),
    album: s.albumname,
    duration: s.interval || 0,
    // albummid 为空时不能拼 URL：会拼出 T002R300x300M000.jpg 这种空 mid 地址，必然 404
    image: s.albummid
      ? `https://y.qq.com/music/photo_new/T002R300x300M000${s.albummid}.jpg?max_age=2592000`
      : '',
  }))
}

// 获取播放地址：sip + purl 拼成真实音频 URL
async function getPlayUrl(mid) {
  const guid = String(
    Math.floor(1000000000 + Math.random() * 9000000000)
  )
  // P0-06：登录态用真实 uin / g_tk，未登录回退游客值（保持原有可播放性）
  const cookie = getCookie()
  const uin = cookie ? cookieUin() : '0'
  const token = cookie && uin !== '0' ? String(gtk()) : '5381'
  const data = {
    req_0: {
      module: 'vkey.GetVkeyServer',
      method: 'CgiGetVkey',
      param: {
        guid,
        songmid: [mid],
        songtype: [0],
        uin,
        loginflag: 1,
        platform: '20',
      },
    },
    comm: { uin: Number(uin) || 0, format: 'json', ct: 24, cv: 0 },
  }
  const qs = new URLSearchParams({
    '-': 'getplaysongvkey',
    g_tk: token,
    loginUin: uin,
    hostUin: '0',
    format: 'json',
    inCharset: 'utf8',
    outCharset: 'utf-8',
    notice: '0',
    platform: 'yqq.json',
    needNewCode: '0',
    data: JSON.stringify(data),
  })
  const headers = {}
  if (cookie) headers.Cookie = cookie
  const json = await request(
    'https://u.y.qq.com/cgi-bin/musicu.fcg?' + qs.toString(),
    { headers }
  )
  const info = json?.req_0?.data?.midurlinfo?.[0]
  const sips = json?.req_0?.data?.sip || []
  if (!info || !info.purl) {
    return {
      ok: false,
      code: info?.result ?? json?.req_0?.data?.retcode ?? json?.req_0?.code,
      msg: json?.req_0?.data?.msg || '无法获取播放地址（可能需要登录或该歌曲无版权）',
    }
  }
  const sip = sips.find((s) => /stream|qqmusic|\.tc\.qq\.com/.test(s)) || sips[0] || ''
  return { ok: true, url: sip + info.purl }
}

// 获取歌词（LRC 原文 + 翻译，base64 解码）
async function getLyric(mid) {
  const json = await request(
    'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=' +
      encodeURIComponent(mid) +
      '&format=json&nobase64=0'
  )
  const decode = (s) => {
    if (!s) return ''
    try {
      return Buffer.from(s, 'base64').toString('utf-8')
    } catch {
      return s
    }
  }
  return { lyric: decode(json?.lyric), trans: decode(json?.trans) }
}

// 我的收藏（我喜欢）：QQ 音乐 App 同款官方 CGI（music.srfDissInfo.DissInfo/CgiGetDiss, dirid=201）
// 分页拉全 songlist（每页 30），确保收藏几百首都完整。
async function getFavorite(limit = 0) {
  const cookie = getCookie()
  if (!cookie) return { ok: false, needLogin: true, msg: '扫码登录后可查看我的收藏' }
  const api = await getApi()
  if (!api.requestCgi) {
    // 兜底：老包走 playlist_track_all
    const uRes = await api.user_playlist({ cookie })
    const playlists = uRes?.body?.data?.v_playlist || []
    if (!playlists.length) return { ok: false, needLogin: true, msg: '未获取到收藏歌单，请重新登录' }
    const fav = playlists.find((p) => p.dirName === '我喜欢') || playlists[0]
    const res = await api.playlist_track_all({ id: fav.tid, limit: 1000, offset: 0, cookie })
    const all = res?.body?.songs || []
    const list = limit > 0 ? all.slice(0, limit) : all
    return { ok: true, name: fav.dirName, total: res?.body?.total || fav.songNum || all.length, list: list.map(mapSong) }
  }
  const req = (songBegin, songNum) =>
    api.requestCgi('music.srfDissInfo.DissInfo', 'CgiGetDiss', {
      disstid: 0, dirid: 201, tag: true, song_begin: songBegin, song_num: songNum,
      userinfo: true, orderlist: true,
    }, { platform: 'h5', sign: false, cookie, timeout: 10000 })

  const all = []
  let name = '我喜欢'
  let total = 0
  const PAGE = 100
  for (let begin = 0; begin < 2000; begin += PAGE) {
    let r
    try { r = await req(begin, PAGE) } catch (_) { break }
    const body = r?.body || {}
    if (body.code !== 0 && begin === 0) return { ok: false, needLogin: true, msg: body.msg || '登录态失效，请重新扫码登录' }
    if (begin === 0) {
      name = body.dirinfo?.title || '我喜欢'
      total = body.total_song_num || body.dirinfo?.songnum || 0
    }
    const songs = body.songlist || []
    for (const s of songs) if (s && s.mid) all.push(mapSong(s))
    if (!body.hasmore || !songs.length) break
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  const list = limit > 0 ? all.slice(0, limit) : all
  return { ok: true, name, total: total || all.length, list }
}

// 猜你想听：QQ 音乐官方推荐新歌（无需登录）
// limit<=0 表示返回全部
async function getRecommend(limit = 0) {
  const api = await getApi()
  const cookie = getCookie()
  const r = await api.recommend_songs({ type: 5, cookie: cookie || undefined })
  const list = r?.body?.data?.songlist || []
  return { ok: true, total: list.length, list: (limit > 0 ? list.slice(0, limit) : list).map(mapSong) }
}

// 分批并发拉取分页（小并发 + 短间隔：比纯串行快 3~4 倍，又不触发限流）
// fetchOne(page) 返回 Promise；extract(r) 返回该页曲目数组；返回去重后的曲目数组。
async function fetchPagesBatched(totalPages, fetchOne, extract, batchSize, gap) {
  const seen = new Set()
  const list = []
  for (let base = 0; base < totalPages; base += batchSize) {
    const jobs = []
    for (let p = base; p < Math.min(base + batchSize, totalPages); p++) {
      jobs.push(Promise.resolve().then(() => fetchOne(p)).then(extract).catch(() => []))
    }
    const results = await Promise.all(jobs)
    for (const songs of results) {
      for (const s of songs) {
        const mid = s && (s.mid || s.id)
        if (!mid || seen.has(mid)) continue
        seen.add(mid)
        list.push(s)
      }
    }
    if (base + batchSize < totalPages) await new Promise((resolve) => setTimeout(resolve, gap))
  }
  return list
}

// 猜你想听：QQ 音乐官方个性化推荐（雷达 GetRadarSong，无限推荐流）
// 分批并发翻页去重，凑出足够大的不重复推荐池，避免卡片反复循环同几首。
async function getGuess(pages = 0, limit = 0) {
  const api = await getApi()
  const cookie = getCookie()
  if (!api.requestCgi) throw new Error('当前 QQ 音乐 API 版本不支持个性化推荐接口')
  const totalPages = pages > 0 ? pages : 20
  const opt = { platform: 'h5', sign: false, cookie: cookie || undefined, timeout: 10000 }
  const songs = await fetchPagesBatched(
    totalPages,
    (page) => api.requestCgi('music.recommend.TrackRelationServer', 'GetRadarSong', { Page: page }, opt),
    (r) => ((r?.body?.VecSongs || []).map((x) => x && x.Track).filter(Boolean)),
    3, 150
  )
  const list = songs.map(mapSong)
  const out = limit > 0 ? list.slice(0, limit) : list
  return { ok: true, total: out.length, list: out, source: 'radar' }
}

// 猜你想听（电台版）：QQ 音乐官方「猜你喜欢」电台（id=99，get_radio_track）
// 分批并发翻页去重，凑出足够大的不重复池，避免卡片反复循环同几首。
async function getRadioTrack(pages = 0, limit = 0) {
  const api = await getApi()
  const cookie = getCookie()
  if (!api.requestCgi) throw new Error('当前 QQ 音乐 API 版本不支持电台推荐接口')
  const totalPages = pages > 0 ? pages : 20
  const opt = { platform: 'h5', sign: false, cookie: cookie || undefined, timeout: 10000 }
  const songs = await fetchPagesBatched(
    totalPages,
    (page) => api.requestCgi('music.radioProxy.MbTrackRadioSvr', 'get_radio_track', { id: 99, page }, opt),
    (r) => (r?.body?.tracks || []).filter(Boolean),
    2, 120
  )
  const list = songs.map(mapSong)
  const out = limit > 0 ? list.slice(0, limit) : list
  return { ok: true, total: out.length, list: out, source: 'radio', name: '猜你喜欢' }
}

// QQ 音乐官方巅峰榜·热歌榜（topid=26，App 同款官方 CGI）
// 用 music.musicToplist.Toplist/GetDetail 分页取 300 首（含 songId），
// 再用 music.trackInfo.UniformRuleCtrl/CgiGetTrackInfo 批量换 mid（播放链路需要 mid）。
async function getHot(limit = 0) {
  const api = await getApi()
  const cookie = getCookie()
  if (!api.requestCgi) throw new Error('当前 QQ 音乐 API 版本不支持官方榜单接口')
  const req = (module, method, param) =>
    api.requestCgi(module, method, param, {
      platform: 'h5', sign: false, cookie: cookie || undefined, timeout: 10000,
    })
  // 1) 榜单详情：begin/num 分页，topid=26 共 300 首
  const detail = await req('music.musicToplist.Toplist', 'GetDetail', { topid: 26, begin: 0, num: 300 })
  const d = detail?.body?.data || detail?.body?.GetDetail?.data || detail?.body?.req_0?.data || {}
  const songs = d.song || []
  const title = d.title || '巅峰榜·热歌'
  if (!songs.length) return { ok: false, msg: '榜单数据为空' }
  // 2) 批量把 songId 换成完整曲目（拿 mid / 歌手 / 专辑 / 封面）
  const ids = songs.map((s) => s.songId).filter(Boolean)
  const tracks = []
  const BATCH = 60
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH)
    let info
    try {
      info = await req('music.trackInfo.UniformRuleCtrl', 'CgiGetTrackInfo', {
        ids: chunk, types: chunk.map(() => 0),
      })
    } catch (_) { continue }
    const v = info?.body?.CgiGetTrackInfo || info?.body?.req_0 || info?.body || {}
    const got = v?.data?.tracks || v?.tracks || []
    for (const t of got) if (t && t.mid) tracks.push(mapSong(t))
    if (i + BATCH < ids.length) await new Promise((resolve) => setTimeout(resolve, 300))
  }
  const out = limit > 0 ? tracks.slice(0, limit) : tracks
  return { ok: true, name: title, total: tracks.length, list: out }
}

function register(ipcMain) {
  ipcMain.handle('qq-search', async (_e, { keyword, page, count }) => {
    try {
      return { ok: true, list: await search(keyword, page || 1, count || 20) }
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-playurl', async (_e, mid) => {
    try {
      return await getPlayUrl(mid)
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-lyric', async (_e, mid) => {
    try {
      return { ok: true, ...(await getLyric(mid)) }
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-favorite', async (_e, limit) => {
    try {
      return await getFavorite(limit || 0)
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-recommend', async (_e, limit) => {
    try {
      return await getRecommend(limit || 0)
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-guess', async (_e, pages, limit) => {
    try {
      return await getGuess(pages || 0, limit || 0)
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-radio-track', async (_e, pages, limit) => {
    try {
      return await getRadioTrack(pages || 0, limit || 0)
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-hot', async (_e, limit) => {
    try {
      return await getHot(limit || 0)
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-has-cookie', () => Boolean(getCookie()))
  ipcMain.handle('qq-reload-cookie', () => Boolean(getCookie()))
}

module.exports = { register, search, getPlayUrl, getLyric, getFavorite, getRecommend, getGuess, getRadioTrack, getHot }
