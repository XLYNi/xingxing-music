// 网易云音乐官方音源模块（Electron 主进程）
// 复用 netease-login.cjs 的 weapi 加密与扫码登录态，直连网易云官方接口：
//   搜索 /weapi/search/get
//   播放 URL /weapi/song/enhance/player/url/v1
//   歌词 /weapi/song/lyric
//   收藏（我喜欢的音乐）/weapi/user/playlist + /weapi/v3/playlist/detail
//   心动模式 /eapi/api/playmode/intelligence/list（eapi 加密）
//   私人漫游 /weapi/v1/radio/get（每次 1 首，反复拉取去重成池）
//   私人雷达（每日推荐）/weapi/v3/discovery/recommend/songs
const crypto = require('crypto')
const ne = require('./netease-login.cjs')

const _post = ne.post
const getCookie = ne.getCookie
const getCsrf = () => {
  const m = /__csrf=([^;]+)/.exec(getCookie())
  return m ? m[1] : ''
}

// weapi POST（返回已解析 json）—— 必须传登录 cookie，否则是游客身份
const post = async (pathname, data) => (await _post(pathname, { ...data, csrf_token: getCsrf() }, getCookie())).json

// eapi POST（心动模式等 /api 接口需要）：AES-ECB(key='e82ckenh8dichen8')
const EAPI_KEY = 'e82ckenh8dichen8'
function eapiBody(pathname, obj) {
  const text = typeof obj === 'object' ? JSON.stringify(obj) : String(obj)
  const digest = crypto.createHash('md5').update(`nobody${pathname}use${text}md5forencrypt`).digest('hex')
  const data = `${pathname}-36cd479b6b5-${text}-36cd479b6b5-${digest}`
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(EAPI_KEY), null)
  return new URLSearchParams({ params: Buffer.concat([cipher.update(data, 'utf8'), cipher.final()]).toString('hex') }).toString()
}
function postEapi(pathname, obj) {
  const body = eapiBody(pathname, obj)
  return new Promise((resolve) => {
    const req = require('https').request(
      {
        hostname: 'music.163.com', port: 443, path: '/eapi' + pathname, method: 'POST',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
          Referer: 'https://music.163.com/', Origin: 'https://music.163.com',
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(body),
          Cookie: getCookie(),
        },
      },
      (res) => {
        let d = ''
        res.on('data', (c) => (d += c))
        res.on('end', () => {
          try { resolve(JSON.parse(d)) } catch { resolve({ code: -99, raw: d.slice(0, 120) }) }
        })
      }
    )
    req.on('error', (e) => resolve({ code: -98, msg: e.message }))
    req.setTimeout(12000, () => { req.destroy(); resolve({ code: -97, msg: 'timeout' }) })
    req.write(body)
    req.end()
  })
}

// 统一的曲目映射（前端 toOnlineTrack 用 source='netease' 分支识别）
function mapSong(s) {
  if (!s) return null
  const id = s.id
  const artists = s.artists || s.ar || s.singer || []
  const pic = s.album?.picUrl || s.album?.blurPicUrl || s.picUrl || ''
  return {
    mid: String(id),
    title: s.name || '',
    artist: (Array.isArray(artists) ? artists : []).map((x) => (typeof x === 'string' ? x : x.name)).join(' / '),
    album: s.album?.name || '',
    duration: s.duration ? Math.round(s.duration / 1000) : (s.interval || 0),
    image: pic ? pic.replace(/^http:/, 'https:') : '',
  }
}

// ---------- 基础：搜索 / 播放 / 歌词 ----------
async function search(keyword, count = 30) {
  const j = await post('/weapi/search/get', { s: String(keyword || ''), type: 1, offset: 0, limit: count || 30, total: true })
  if (j.code !== 200) return { ok: false, msg: j.msg || ('搜索失败 ' + j.code), list: [] }
  const songs = j.result?.songs || []
  return { ok: true, total: j.result?.songCount || songs.length, list: songs.map(mapSong).filter(Boolean) }
}

// 查询一批歌曲的可播放状态（一次批量请求，0.1s 级）→ 返回有源的 id 集合
// 用于推荐池过滤：官方 dailySongs/radio 里常混入版权限制(code=-110)的歌，
// 不过滤的话卡片随机到这些歌就会「暂无可播放音源」。
async function playableIds(ids) {
  const valid = [...new Set(ids.map(String).filter(Boolean))]
  if (!valid.length) return new Set()
  const ok = new Set()
  // 分批，避免 URL 过长
  for (let i = 0; i < valid.length; i += 100) {
    const chunk = valid.slice(i, i + 100)
    try {
      const j = await post('/weapi/song/enhance/player/url/v1', { ids: chunk, level: 'standard', encodeType: 'aac' })
      for (const it of (j.data || [])) if (it.code === 200 && it.url) ok.add(String(it.id))
    } catch { /* 单批失败不影响其它批 */ }
  }
  return ok
}

// 过滤推荐池，剔除无版权/无音源的歌曲；全被过滤时保留原列表避免空卡片
async function filterPlayable(result) {
  if (!result?.ok || !Array.isArray(result.list) || !result.list.length) return result
  const ok = await playableIds(result.list.map((t) => t.mid))
  const kept = result.list.filter((t) => ok.has(String(t.mid)))
  if (!kept.length) return result // 保守：宁可保留也无把卡片清空
  return { ...result, list: kept, total: kept.length }
}

async function getPlayUrl(id) {
  // 优先高音质；若该档位无源（部分版权曲只给标准音质），自动降级 standard 再试
  let item = null
  for (const level of ['exhigh', 'standard']) {
    const j = await post('/weapi/song/enhance/player/url/v1', {
      ids: [String(id)], level, encodeType: 'aac',
    })
    if (j.code !== 200) return { ok: false, msg: j.msg || ('获取播放链接失败 ' + j.code) }
    item = j.data?.[0]
    if (item && item.code === 200 && item.url) break
    item = null
  }
  if (!item || !item.url) return { ok: false, msg: '该歌曲暂无可播放音源' }
  // 网易云新版直链带 authSecret 签名，第三方客户端请求 CDN 会被拒（403 Tengine）。
  // 实测去掉该参数后同一链接可正常 206 播放，其余签名参数保留即可。
  let url = item.url
  try {
    const u = new URL(url)
    u.searchParams.delete('authSecret')
    url = u.toString()
  } catch { /* URL 解析失败时保持原样 */ }
  return { ok: true, url: url.replace(/^http:/, 'https:') }
}

async function getLyric(id) {
  const j = await post('/weapi/song/lyric', { id: String(id), lv: 1, kv: 1, tv: -1 })
  if (j.code !== 200) return { ok: false, msg: '歌词获取失败' }
  return { ok: true, lyric: j.lrc?.lyric || '', trans: j.tlyric?.lyric || '' }
}

// ---------- 用户：我的收藏（我喜欢的音乐） ----------
async function getUserId() {
  // 从账号接口取 uid（profile 为空时回落到 cookie 内 userid 字段）
  const j = await post('/weapi/w/nuser/account/get', {})
  const uid = j.profile?.userId || j.account?.id
  if (uid) return uid
  const m = /userid=(\d+)/i.exec(getCookie())
  return m ? m[1] : ''
}

async function getFavorite(limit = 0) {
  if (!ne.hasCookie()) return { ok: false, needLogin: true, msg: '扫码登录后可查看我的收藏' }
  const uid = await getUserId()
  if (!uid) return { ok: false, needLogin: true, msg: '未获取到登录用户，请重新登录' }
  const pl = await post('/weapi/user/playlist', { uid, limit: 100, offset: 0 })
  const fav = (pl.playlist || []).find((p) => p.specialType === 5) || (pl.playlist || [])[0]
  if (!fav) return { ok: false, msg: '未找到「我喜欢的音乐」歌单' }
  // 歌单详情一次拿全（trackIds 即全量顺序；v3 detail 自带 tracks）
  const d = await post('/weapi/v3/playlist/detail', { id: fav.id, n: 100000, s: 0 })
  let songs = d.playlist?.tracks || []
  // 若 detail 只给了 trackIds 没给 tracks，则按 id 批量取详情
  if ((!songs || !songs.length) && (d.playlist?.trackIds || []).length) {
    const ids = d.playlist.trackIds.map((x) => x.id)
    songs = await getSongsByIds(ids)
  }
  const out = limit > 0 ? songs.slice(0, limit) : songs
  return { ok: true, name: fav.name || '我喜欢的音乐', total: songs.length, list: out.map(mapSong).filter(Boolean) }
}

// 按 id 批量取歌曲详情（每次 limit 个，规避过长）
async function getSongsByIds(ids) {
  const out = []
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    try {
      const j = await post('/weapi/v3/song/detail', {
        c: JSON.stringify(chunk.map((id) => ({ id }))),
      })
      out.push(...(j.songs || []))
    } catch { /* 跳过失败批次 */ }
  }
  return out
}

// ---------- 心动模式 ----------
async function getHeartbeat(count = 100) {
  if (!ne.hasCookie()) return { ok: false, needLogin: true, msg: '心动模式需要登录' }
  // 需要红心歌单 id + 一首当前播放曲；无红心歌时退回私人漫游
  let favId = ''
  let seedId = ''
  try {
    const uid = await getUserId()
    const pl = await post('/weapi/user/playlist', { uid, limit: 100, offset: 0 })
    const fav = (pl.playlist || []).find((p) => p.specialType === 5)
    if (fav) {
      favId = fav.id
      const d = await post('/weapi/v3/playlist/detail', { id: fav.id, n: 10, s: 0 })
      seedId = d.playlist?.tracks?.[0]?.id || d.playlist?.trackIds?.[0]?.id || ''
    }
  } catch { /* 下面回落 */ }
  if (!favId || !seedId) {
    const fb = await getRoaming(30)
    return { ...fb, source: 'roaming-fallback' }
  }
  const j = await postEapi('/api/playmode/intelligence/list', {
    songId: seedId, playlistId: favId, type: 'fromPlayOne',
    startMusicId: seedId, count: count || 100,
  })
  if (j.code !== 200 || !Array.isArray(j.data)) return { ok: false, msg: '心动模式获取失败' }
  // 部分推荐项只有 id 没有 songInfo.name（版权/下架），过滤掉避免显示空白卡片
  const songs = j.data.map((x) => x.songInfo || x).filter((s) => s && s.name)
  return await filterPlayable({ ok: true, total: songs.length, list: songs.map(mapSong).filter(Boolean), source: 'heartbeat' })
}

// ---------- 私人漫游（私人 FM）----------
async function getRoaming(pulls = 20) {
  if (!ne.hasCookie()) return { ok: false, needLogin: true, msg: '私人漫游需要登录' }
  const seen = new Set()
  const list = []
  for (let i = 0; i < (pulls || 20); i++) {
    let j
    try { j = await post('/weapi/v1/radio/get', {}) } catch { break }
    if (j.code !== 200 || !j.data?.length) break
    for (const s of j.data) {
      const id = s.id
      if (!id || seen.has(id)) continue
      seen.add(id)
      const m = mapSong(s)
      if (m) list.push(m)
    }
    await new Promise((r) => setTimeout(r, 120))
  }
  return await filterPlayable({ ok: true, total: list.length, list, source: 'roaming' })
}

// ---------- 私人雷达（每日推荐）----------
async function getRadar() {
  if (!ne.hasCookie()) return { ok: false, needLogin: true, msg: '私人雷达需要登录' }
  const j = await post('/weapi/v3/discovery/recommend/songs', {})
  if (j.code !== 200) return { ok: false, msg: '私人雷达获取失败' }
  const songs = j.data?.dailySongs || []
  return await filterPlayable({ ok: true, total: songs.length, list: songs.map(mapSong).filter(Boolean), source: 'radar' })
}

// ---------- IPC 注册 ----------
function register(ipcMain) {
  ipcMain.handle('netease-search', async (_e, keyword, count) => {
    try { return await search(keyword, count) } catch (err) { return { ok: false, msg: err.message, list: [] } }
  })
  ipcMain.handle('netease-playurl', async (_e, id) => {
    try { return await getPlayUrl(id) } catch (err) { return { ok: false, msg: err.message } }
  })
  ipcMain.handle('netease-lyric', async (_e, id) => {
    try { return await getLyric(id) } catch (err) { return { ok: false, msg: err.message } }
  })
  ipcMain.handle('netease-favorite', async (_e, limit) => {
    try { return await getFavorite(limit || 0) } catch (err) { return { ok: false, msg: err.message } }
  })
  ipcMain.handle('netease-heartbeat', async (_e, count) => {
    try { return await getHeartbeat(count || 100) } catch (err) { return { ok: false, msg: err.message } }
  })
  ipcMain.handle('netease-roaming', async (_e, pulls) => {
    try { return await getRoaming(pulls || 20) } catch (err) { return { ok: false, msg: err.message } }
  })
  ipcMain.handle('netease-radar', async () => {
    try { return await getRadar() } catch (err) { return { ok: false, msg: err.message } }
  })
}

module.exports = {
  register, search, getPlayUrl, getLyric, getFavorite,
  getHeartbeat, getRoaming, getRadar, getUserId,
}
