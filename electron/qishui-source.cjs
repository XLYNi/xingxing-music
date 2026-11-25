// 汽水音乐完整音源（Electron 主进程）
// 复用 qishui-login.cjs 的会话与 api 实例（搜索/播放/歌词均为车机公开读接口，无需登录）。
// 上游返回：搜索 base_info/related_info/display_info；播放 audio 返回明文试听链接；
// 歌词原文是「逐字时间戳」格式，需转成标准 LRC 供前端复用现有解析器。
const { getApi } = require('./qishui-login.cjs')

// 把汽水封面引用拼成可访问 URL
// display_info.cover_url = { uri, urls:[host...], template_prefix }
function coverUrl(info) {
  const cover = info?.display_info?.cover_url
  if (!cover || !cover.uri) return ''
  const host = (cover.urls && cover.urls[0]) || 'https://p3-luna.douyinpic.com/img/'
  const prefix = cover.template_prefix || 'tplv-b829550vbb'
  return `${host}${cover.uri}~${prefix}-image.image`
}

function artists(info) {
  const links = info?.related_info?.artist_links
  if (!Array.isArray(links) || !links.length) return '未知歌手'
  return links.map((a) => a.name || a.simple_display_name).filter(Boolean).join(' / ') || '未知歌手'
}

// 映射汽水曲目为应用统一曲目模型（与 QQ / 落雪一致）
function mapTrack(item) {
  const id = String(item.id || item.base_info?.id || '')
  const name = item.base_info?.name || ''
  const durMs = Number(item.base_info?.duration_ms || 0)
  return {
    mid: id,
    title: name,
    artist: artists(item),
    image: coverUrl(item),
    duration: Math.round(durMs / 1000),
    album: item.related_info?.album_link?.name || '',
  }
}

async function search(keyword, count) {
  const api = getApi()
  const res = await api.request('search', { query: keyword, limit: Math.min(count || 20, 50), offset: 0 })
  if (!res.ok) throw new Error(res.error?.message || '汽水搜索失败')
  const list = (res.data?.items || []).map(mapTrack).filter((t) => t.mid && t.title)
  return { ok: true, list }
}

async function getPlayUrl(track) {
  const id = String(track.mid || track.id || '')
  if (!id) return { ok: false, msg: '缺少汽水歌曲 ID' }
  const api = getApi()
  const res = await api.request('audio', { id, quality: 'standard' })
  if (!res.ok) return { ok: false, msg: res.error?.message || '无法获取汽水播放链接' }
  const url = res.data?.url
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, msg: '汽水未返回有效播放链接' }
  return {
    ok: true,
    url,
    ...(res.data.preview ? { preview: true } : {}),
    ...(res.data.clipStartMs ? { clipStartMs: res.data.clipStartMs } : {}),
  }
}

// 逐字时间戳行：「[14690,6530]<0,210,0>故<210,200,0>事...」
// → 标准 LRC 行：「[00:14.690]故事...」
function qishuiLineToLrc(line) {
  const head = line.match(/^\[(\d+),(\d+)\]/)
  if (!head) return ''
  const ms = Number(head[1])
  const total = Math.floor(ms / 1000)
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  const frac = String(ms % 1000).padStart(3, '0')
  // 取每个 <...> 之后紧跟的字符片段，拼成整行文本
  const text = [...line.matchAll(/<[^>]*>([^<]*)/g)].map((m) => m[1]).join('').trim()
  if (!text) return ''
  return `[${mm}:${ss}.${frac}]${text}`
}

function qishuiContentToLrc(content) {
  if (!content) return ''
  return String(content).split(/\r?\n/).map(qishuiLineToLrc).filter(Boolean).join('\n')
}

async function getLyric(track) {
  const id = String(track.mid || track.id || '')
  if (!id) return { ok: false, msg: '缺少汽水歌曲 ID' }
  const api = getApi()
  const res = await api.request('lyrics', { id })
  if (!res.ok) return { ok: false, msg: res.error?.message || '未找到汽水歌词' }
  const entity = res.data?.lyric_entity || {}
  // 原文：逐字时间戳格式，转 LRC
  const lyric = entity.type === 'lrc' && /^\[\d/.test(entity.content || '')
    ? entity.content
    : qishuiContentToLrc(entity.content)
  // 翻译：lang_translations 里第一份带 content 的译文（P1-17：逐字时间戳格式同样要转标准 LRC）
  let trans = ''
  const translations = res.data?.lang_translations || {}
  for (const key of Object.keys(translations)) {
    const t = translations[key]
    if (t?.content) {
      trans = entity.type === 'lrc' && /^\[\d/.test(t.content) ? t.content : qishuiContentToLrc(t.content)
      break
    }
  }
  if (!lyric && !trans) return { ok: false, msg: '该歌曲暂无歌词' }
  return { ok: true, lyric, trans }
}

// ---------- 汽水官方推荐接口（4 张卡片） ----------
// 我的喜欢：liked_songs 只返回 id 列表，逐批补曲目详情
async function getLiked(limit = 300) {
  const api = getApi()
  const res = await api.request('liked_songs')
  if (!res.ok) return { ok: false, needLogin: res.error?.code === 'auth-required', msg: res.error?.message || '获取我的喜欢失败', list: [] }
  const ids = (res.data?.ids || []).slice(0, limit)
  const list = []
  for (let i = 0; i < ids.length; i += 10) {
    // M-11：批间 25ms 节流——300 首=30 批，避免瞬间 30 个并发批次打满上游触发风控；
    // 不减少收录数量，仍遵循"有多少接多少"。
    if (i > 0) await new Promise((r) => setTimeout(r, 25))
    const batch = ids.slice(i, i + 10)
    const parts = await Promise.all(batch.map((id) => api.request('song_detail', { id }).catch(() => null)))
    for (const p of parts) {
      if (!p?.ok || !p.data) continue
      const t = mapTrack(p.data)
      if (t.mid && t.title) list.push(t)
    }
  }
  return { ok: true, name: '我喜欢的音乐', total: res.data?.total ?? ids.length, list }
}

// 最近播放：recent_played 直接返回曲目
async function getRecent(limit = 100) {
  const api = getApi()
  const res = await api.request('recent_played', { limit, offset: 0 })
  if (!res.ok) return { ok: false, needLogin: res.error?.code === 'auth-required', msg: res.error?.message || '获取最近播放失败', list: [] }
  const list = (res.data?.items || []).map(mapTrack).filter((t) => t.mid && t.title)
  return { ok: true, total: list.length, list }
}

// 推荐流：同一队列反复拉取去重，做随机池（feed 内部队列串行推进，包每次固定返回 30 首）
// 4 页约 120 首足够一轮洗牌不重复；8 页要 13 秒太慢，首屏体验差
async function getFeed(pages = 4) {
  const api = getApi()
  const seen = new Set()
  const list = []
  for (let i = 0; i < pages; i++) {
    let res
    try { res = await api.request('feed', { count: 30, queue: 'fm', first: i === 0 }) } catch { break }
    if (!res.ok) { if (i === 0) return { ok: false, msg: res.error?.message || '推荐流获取失败', list: [] }; break }
    const items = res.data?.items || []
    for (const it of items) {
      const t = mapTrack(it)
      if (!t.mid || !t.title || seen.has(t.mid)) continue
      seen.add(t.mid)
      list.push(t)
    }
    if (!res.data?.hasMore) break
  }
  return { ok: true, total: list.length, list, source: 'feed' }
}

// 场景电台：官方 feed_modes 取场景，随机选一个拉取该场景曲目
async function getSceneFeed(count = 30) {
  const api = getApi()
  const modesRes = await api.request('feed_modes')
  if (!modesRes.ok || !Array.isArray(modesRes.data) || !modesRes.data.length) {
    return { ok: false, msg: '场景电台获取失败', list: [] }
  }
  const modes = modesRes.data
  const mode = modes[Math.floor(Math.random() * modes.length)]
  const res = await api.request('feed', { count, scene: mode.id, queue: 'fm' })
  if (!res.ok) return { ok: false, msg: res.error?.message || '场景曲目获取失败', list: [] }
  const list = (res.data?.items || []).map(mapTrack).filter((t) => t.mid && t.title)
  return { ok: true, total: list.length, list, scene: mode.name, sceneId: mode.id, source: 'scene' }
}

function register(ipcMain) {
  ipcMain.handle('qishui-search', async (_e, { keyword, count }) => {
    try { return await search(keyword, count) }
    catch (err) { return { ok: false, msg: err.message || String(err) } }
  })
  ipcMain.handle('qishui-playurl', async (_e, track) => {
    try { return await getPlayUrl(track || {}) }
    catch (err) { return { ok: false, msg: err.message || String(err) } }
  })
  ipcMain.handle('qishui-lyric', async (_e, track) => {
    try { return await getLyric(track || {}) }
    catch (err) { return { ok: false, msg: err.message || String(err) } }
  })
  ipcMain.handle('qishui-liked', async () => {
    try { return await getLiked() } catch (err) { return { ok: false, msg: err.message || String(err), list: [] } }
  })
  ipcMain.handle('qishui-recent', async (_e, limit) => {
    try { return await getRecent(limit || 100) } catch (err) { return { ok: false, msg: err.message || String(err), list: [] } }
  })
  ipcMain.handle('qishui-feed', async (_e, pages) => {
    try { return await getFeed(pages || 4) } catch (err) { return { ok: false, msg: err.message || String(err), list: [] } }
  })
  ipcMain.handle('qishui-scene-feed', async (_e, count) => {
    try { return await getSceneFeed(count || 30) } catch (err) { return { ok: false, msg: err.message || String(err), list: [] } }
  })
}

module.exports = { register, search, getPlayUrl, getLyric, getLiked, getRecent, getFeed, getSceneFeed }
