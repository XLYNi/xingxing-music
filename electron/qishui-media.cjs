/* 汽水音源 · 搜索、取流与歌词。对外只暴露纯数据与可注入 client 的结果，IPC 在 qishui-ipc 注册。 */
const { call, isAuthError, errCode } = require('./qishui-client.cjs')
const { seoTrack } = require('./qishui-luna.cjs')
const { abortError } = require('./lib/search-session.cjs')
const { errorMessage } = require('./lib/errors.cjs')
/**
 * @typedef {{
 *   urls?: unknown[],
 *   uri?: string,
 *   template_prefix?: string,
 * }} QishuiCover
 * @typedef {{
 *   id?: string | number,
 *   base_info?: {
 *     id?: string | number,
 *     name?: string,
 *     duration_ms?: number | string,
 *     owner_id?: string | number,
 *     track_cnt?: number,
 *     media_count?: number,
 *     resource_cnt?: { track_cnt?: number },
 *     type?: number,
 *   },
 *   related_info?: {
 *     artist_links?: Array<{ name?: string, simple_display_name?: string }>,
 *     album_link?: { name?: string },
 *   },
 *   display_info?: { cover_url?: QishuiCover },
 * }} QishuiRawTrack
 * @typedef {{
 *   mid: string,
 *   title: string,
 *   artist: string,
 *   image: string,
 *   duration: number,
 *   album: string,
 * }} QishuiTrack
 * @typedef {{
 *   id?: string | number,
 *   name?: string,
 * }} QishuiMode
 * @typedef {{
 *   ok: boolean,
 *   list?: QishuiTrack[],
 *   total?: number,
 *   offset?: number,
 *   expected?: number,
 *   whole?: boolean,
 *   partial?: boolean,
 *   skipped?: number,
 *   hasMore?: boolean,
 *   source?: string,
 *   scene?: string,
 *   sceneId?: string,
 *   msg?: string,
 *   needLogin?: boolean,
 *   url?: string,
 *   quality?: string,
 *   preview?: boolean,
 *   clipStartMs?: number,
 *   lyric?: string,
 *   yrc?: string,
 *   trans?: string,
 *   name?: string,
 * }} QishuiResult
 * @typedef {{ at: number, value: QishuiResult }} QishuiFirstCell
 * @typedef {{ key: string, at: number, value: QishuiResult }} QishuiLikedCache
 * @typedef {{ key: string, promise: Promise<QishuiResult> }} QishuiLikedInflight
 * @typedef {{ at: number, limit: number, uid: string, value: QishuiResult }} QishuiRecentCache
 * @typedef {{ id: string, ownerId: string, trackCnt: number }} QishuiPlaylistRef
 * @typedef {{
 *   keyword?: string,
 *   count?: number,
 *   offset?: number,
 *   sessionId?: string,
 *   track?: { mid?: string | number, id?: string | number },
 *   quality?: string,
 *   limit?: number,
 *   playedMids?: unknown[],
 *   isFirst?: boolean,
 *   sceneModeId?: string | number,
 *   id?: string,
 * }} QishuiIpcPayload
 * @typedef {(event: import('electron').IpcMainInvokeEvent, payload: QishuiIpcPayload) => Promise<unknown>} QishuiIpcHandler
 */

/** @param {unknown} err @returns {string} */
function qishuiErrorText(err) {
  return String(errCode(err) || errorMessage(err) || '')
}

// 抖音图片服务：urls[0] + uri + ~tplv-<prefix>-crop-center:500:500.jpg
/**
 * @param {QishuiCover | null | undefined} u
 */
function coverFromUrlCover(u) {
  if (!u || typeof u !== 'object') return ''
  const first = typeof u.urls?.[0] === 'string' ? u.urls[0] : ''
  const uri = typeof u.uri === 'string' ? u.uri : ''
  if (/^https?:\/\//i.test(first) && (!uri || first.includes(uri) || first.includes('?'))) return first
  if (!first && !uri) return ''
  let base = first
  // 协议相对地址必须补 https，否则渲染层拿到的是无效封面 URL。
  if (base.startsWith('//')) base = 'https:' + base
  let cover = base.includes(uri) ? base : `${base}${uri}`
  // 仍不是绝对 http(s) 的相对路径不回传，避免 <img> 反复 404。
  if (!/^https?:\/\//i.test(cover)) return ''
  if (cover && !cover.includes('~') && !cover.includes('?')) {
    const prefix = String(u.template_prefix || 'tplv-b829550vbb').replace(/^tplv-/, '')
    cover += `~tplv-${prefix || 'b829550vbb'}-crop-center:500:500.jpg`
  }
  return cover
}

// 车机曲目的展示字段：base_info.name / related_info.artist_links / display_info.cover_url
/**
 * @param {QishuiRawTrack} raw
 * @returns {QishuiTrack | null}
 */
function mapTrack(raw) {
  if (!raw?.id) return null
  const base = raw.base_info || {}
  const rel = raw.related_info || {}
  const disp = raw.display_info || {}
  const artists = Array.isArray(rel.artist_links)
    ? rel.artist_links.map((a) => a?.name || a?.simple_display_name || '').filter(Boolean)
    : []
  return {
    mid: String(raw.id),
    title: String(base.name || raw.id),
    artist: artists.join(' / ') || '未知歌手',
    image: coverFromUrlCover(disp.cover_url),
    duration: base.duration_ms ? Math.round(Number(base.duration_ms) / 1000) : 0,
    album: String(rel.album_link?.name || ''),
  }
}

/**
 * @param {unknown} items
 * @returns {QishuiTrack[]}
 */
function mapList(items) {
  const rows = /** @type {QishuiRawTrack[]} */ (Array.isArray(items) ? items : [])
  return rows.map(mapTrack).filter((t) => t !== null)
}

/**
 * @param {string} [msg]
 * @returns {QishuiResult}
 */
function authFail(msg) {
  return { ok: false, needLogin: true, msg: msg || '请先登录汽水音乐', list: [] }
}

/**
 * @param {string} keyword
 * @param {number} count
 * @param {number} [offset]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<QishuiResult>}
 */
async function search(keyword, count = 20, offset = 0, signal) {
  try {
    const start = Math.max(0, Math.floor(Number(offset) || 0))
    // 汽水搜索接口以 limit/offset 分页；服务端忽略 offset 时上层会按曲目键去重，
    // 不会把重复结果塞进列表。
    const data = /** @type {{ items?: QishuiRawTrack[], total?: number }} */ (
      await call(
        'search',
        {
          query: String(keyword || ''),
          limit: Math.min(count || 20, 50),
          offset: start,
        },
        { signal },
      )
    )
    const list = mapList(data?.items)
    return { ok: true, list, total: Number(data?.total) || list.length, offset: start }
  } catch (err) {
    if (signal?.aborted) throw abortError()
    if (isAuthError(err)) return authFail('汽水搜索需要登录')
    return { ok: false, msg: qishuiErrorText(err), list: [] }
  }
}

const QISHUI_QUALITIES = new Set(['standard', 'high', 'lossless', 'hires'])
// 汽水音频实际会从字节系多个 CDN 下发；只放行这些后缀，避免把任意公网 URL
// 当成媒体源交给渲染层。新增 CDN 时先确认再补进来。
const QISHUI_AUDIO_SUFFIXES = [
  '365yg.com',
  'douyin.com',
  'douyinpic.com',
  'byteimg.com',
  'bytedance.com',
  'ixigua.com',
  'snssdk.com',
  'zijieapi.com',
  'amemv.com',
  'bytecdn.cn',
  'volccdn.com',
  'volces.com',
  'pstatp.com',
  'bdcgslb.com',
  // Luna 取流实际下发的主机族（v5-luna / v5-se-yz-luna 等），与车机域名不重叠。
  'douyinvod.com',
  'douyinscdn.com',
  'bytefcdn.com',
  'byteicdn.com',
  'ibytedtos.com',
  'bytetos.com',
  'volcvideo.com',
  'zjcdn.com',
  'smtcdns.com',
]
/**
 * @param {string} host
 */
function isQishuiAudioHost(host) {
  const h = String(host || '').toLowerCase()
  return QISHUI_AUDIO_SUFFIXES.some((s) => h === s || h.endsWith('.' + s))
}

/**
 * @param {{ mid?: string | number, id?: string | number }} track
 * @param {string} [requestedQuality]
 * @returns {Promise<QishuiResult>}
 */
async function getPlayUrl(track, requestedQuality = 'standard') {
  const id = String(track?.mid || track?.id || '')
  if (!id) return { ok: false, msg: '缺少汽水歌曲 ID' }
  const quality = QISHUI_QUALITIES.has(requestedQuality) ? requestedQuality : 'standard'
  try {
    // 车机 /media/mget 已不下发 player_info，主路径改为 Luna 的 seo_track；
    // 上游现把 video_model 下发为 JSON 字符串，解析由 qishui-luna 的 asVideoModel 负责。
    /** @type {{ url?: string, quality?: string, preview?: boolean, durationMs?: number, clipStartMs?: number, encrypted?: boolean }} */
    let src
    try {
      src = await seoTrack(id, { quality })
    } catch (err) {
      const code = String(/** @type {{code?: string}} */ (err)?.code || '')
      // 匿名拿不到（会员曲/版权）时才动车机接口，避免每首歌都白打一次车机。
      if (
        !['auth-required', 'not-playable', 'upstream', 'rateLimit', 'verify', 'invalid-response'].includes(
          code,
        )
      )
        throw err
      src =
        /** @type {{ url?: string, quality?: string, preview?: boolean, durationMs?: number, clipStartMs?: number, encrypted?: boolean }} */ (
          await call('audio', { id, quality })
        )
    }
    if (src?.encrypted) return { ok: false, msg: '汽水返回了加密音频，暂不支持' }
    if (!src?.url) return { ok: false, msg: '汽水未返回可播放音频' }
    // 上游 URL 不可信：只允许绝对 http(s)，避免把 file:/javascript:/data: 之类
    // 的地址交给渲染层当媒体源。
    let playUrl
    try {
      const parsed = new URL(String(src.url))
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, msg: '汽水返回了不允许的播放地址协议' }
      }
      if (!isQishuiAudioHost(parsed.hostname)) {
        return { ok: false, msg: '汽水返回了不在允许 CDN 内的播放地址' }
      }
      playUrl = parsed.toString()
    } catch {
      return { ok: false, msg: '汽水返回了非法播放地址' }
    }
    return {
      ok: true,
      url: playUrl,
      quality: src.quality || 'standard',
      ...(src.preview ? { preview: true } : {}),
      ...(Number(src.clipStartMs) > 0 ? { clipStartMs: Number(src.clipStartMs) } : {}),
    }
  } catch (err) {
    if (isAuthError(err)) return { ok: false, needLogin: true, msg: '播放汽水歌曲需要登录' }
    const text = qishuiErrorText(err)
    // rejected 是上游非 0 码的兜底分类，直接抛英文码对用户没有信息量。
    return { ok: false, msg: text === 'rejected' ? '汽水拒绝了这次请求：会员专享或版权限制' : text }
  }
}

// 车机歌词是 QRC 行：[startMs,durMs]<charOffset,charDur,flag>字...
// charOffset 是行内相对毫秒；前端 parseYrc 和 QQ/网易 yrc 一样要吃绝对字首，所以这里统一加上行首，否则桌面歌词会把整行字瞬间描满（逐字失效）。
/**
 * @param {unknown} content
 */
function toLrcAndYrc(content) {
  const lrc = []
  const yrc = []
  for (const line of String(content || '').split(/\r?\n/)) {
    const head = line.match(/^\[(\d+),(\d+)\](.*)$/)
    if (!head) continue
    const start = Number(head[1])
    const dur = Number(head[2])
    const body = head[3] || ''
    const plain = body.replace(/<(\d+),(\d+),(-?\d+)>/g, '').trim()
    const timed = body.replace(/<(\d+),(\d+),(-?\d+)>/g, (_, off, charDur, flag) => {
      const raw = Number(off)
      const abs = Number.isFinite(raw) && raw < start ? start + raw : raw
      return `(${abs},${charDur},${flag})`
    })
    if (plain) {
      const total = Math.floor(start / 1000)
      const mm = String(Math.floor(total / 60)).padStart(2, '0')
      const ss = String(total % 60).padStart(2, '0')
      const frac = String(start % 1000).padStart(3, '0')
      lrc.push(`[${mm}:${ss}.${frac}]${plain}`)
    }
    // 不能拿转换后的括号判断“有逐字轴”，歌词正文本身就可能含“(”。
    // 只认真正的 QRC 字级标签 <off,dur,flag>。
    if (/<\d+,\d+,-?\d+>/.test(body)) yrc.push(`[${start},${dur}]${timed}`)
  }
  return { lyric: lrc.join('\n'), yrc: yrc.join('\n') }
}

/**
 * @param {{ mid?: string | number, id?: string | number }} track
 * @returns {Promise<QishuiResult>}
 */
async function getLyric(track) {
  const id = String(track?.mid || track?.id || '')
  if (!id) return { ok: false, msg: '缺少汽水歌曲 ID' }
  try {
    const data = /** @type {{ lyric_entity?: { content?: string } }} */ (await call('lyrics', { id }))
    const content = data?.lyric_entity?.content || ''
    const { lyric, yrc } = toLrcAndYrc(content)
    if (!lyric && !yrc) return { ok: false, msg: '该歌曲暂无歌词' }
    return { ok: true, lyric, trans: '', yrc }
  } catch (err) {
    if (isAuthError(err)) return authFail('查看歌词需要登录')
    return { ok: false, msg: qishuiErrorText(err) }
  }
}
module.exports = {
  qishuiErrorText,
  authFail,
  coverFromUrlCover,
  mapTrack,
  mapList,
  search,
  getPlayUrl,
  getLyric,
}
