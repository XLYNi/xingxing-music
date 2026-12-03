/* 统一播放地址解析：所有音源共用一条链路。纯搬运。 */
import { ElectronAPI } from './trackUtils.js'
import { withTimeout } from './withTimeout.js'
import { errorText } from './errorText.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {Record<string, string>} AudioQuality */
/** @typedef {{ url: string, quality?: string, clipStartMs?: number, preview?: boolean, cached?: boolean }} ResolvedUrl */
/** @typedef {{ preview?: boolean, clipStartMs?: number }} CacheWriteOptions */

const RESOLVE_TIMEOUT_MS = 10000
// 落雪可能要走 CCNET → 酷我官方 → 星海第二引擎；给 LX 单独放宽，其他源保持 10s。
const LX_RESOLVE_TIMEOUT_MS = 15000
// 网易官方无源时会再走一次同 songId 的落雪 WY 兜底（星海冷启动约 6s）。
const NETEASE_RESOLVE_TIMEOUT_MS = 15000

// 取流失败后的档位回退：保持“能播优先”。首次按用户档位，第二次降一档，第三次到标准档。
// QQ / 网易的主进程本身已有档位回退，这里再兜一层是为了覆盖“地址能解析但媒体解码失败”
// 的情况——例如无损 FLAC 在当前 Electron 解码器上失败时，重取 320k 往往就能播。
const QUALITY_FALLBACK = {
  qq: {
    lossless: ['lossless', 'high', 'standard'],
    high: ['high', 'standard', 'standard'],
    standard: ['standard', 'standard', 'standard'],
  },
  netease: {
    lossless: ['lossless', 'exhigh', 'standard'],
    exhigh: ['exhigh', 'higher', 'standard'],
    higher: ['higher', 'standard', 'standard'],
    standard: ['standard', 'standard', 'standard'],
  },
  lx: {
    lossless: ['lossless', 'high', 'standard'],
    high: ['high', 'standard', 'standard'],
    standard: ['standard', 'standard', 'standard'],
  },
  qishui: {
    high: ['high', 'standard', 'standard'],
    standard: ['standard', 'standard', 'standard'],
  },
}

/** @param {string | undefined} source @param {string | undefined} requested @param {number} attempt */
function qualityForAttempt(source, requested, attempt) {
  const chain = /** @type {Record<string, Record<string, string[]>>} */ (QUALITY_FALLBACK)[
    String(source || '')
  ]?.[String(requested || '')]
  if (!chain?.length) return requested || 'standard'
  return chain[Math.min(attempt, chain.length - 1)] || 'standard'
}

// 取流结果短缓存：同一首歌重复播放、上一首/下一首来回切时不重复打音源接口。
// 只缓存第一次尝试的地址；重试（attempt>0）必须重新取流，避免把坏节点再喂回去。
const URL_CACHE_TTL_MS = 5 * 60 * 1000
const URL_CACHE_MAX = 64
/** @type {Map<string, { at: number, value: ResolvedUrl }>} */
const urlCache = new Map()
/** @type {Map<string, Promise<ResolvedUrl>>} */
const urlInflight = new Map()
const AUDIO_CACHE_SOURCES = new Set(['qq', 'netease', 'qishui', 'lx'])

/** @param {Track | null | undefined} track */
export function canCacheTrack(track) {
  return Boolean(
    track &&
    AUDIO_CACHE_SOURCES.has(String(track.source || '')) &&
    !track.path &&
    (track.mid || track.id || track.key || (track.title && track.artist)),
  )
}

/** @param {Track} track @param {string} quality @returns {Promise<ResolvedUrl | null>} */
async function readAudioCache(track, quality) {
  if (!canCacheTrack(track)) return null
  const api = ElectronAPI()
  if (!api?.getCachedAudio) return null
  try {
    const hit = await withTimeout(api.getCachedAudio(track, quality), 1800)
    if (!hit?.ok || !hit.url) return null
    return { url: hit.url, quality: hit.quality || quality, cached: true }
  } catch (_) {
    return null
  }
}

// 播放链路在 canplay 之后调用：只把完整远程音频交给主进程落盘。
// 试听片段和本地文件不缓存；缓存失败不能影响正在播放的媒体元素。
/**
 * @param {Track} track
 * @param {string | undefined} quality
 * @param {string} url
 * @param {CacheWriteOptions} [options]
 */
export function cacheResolvedAudio(track, quality, url, { preview = false, clipStartMs = 0 } = {}) {
  if (!canCacheTrack(track) || preview || Number(clipStartMs) > 0) return
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return
  const api = ElectronAPI()
  if (!api?.putAudioCache) return
  Promise.resolve(api.putAudioCache(track, quality, url)).catch(() => {})
}

/** @param {Track | null | undefined} track */
function cacheId(track) {
  if (track?.source === 'local') return String(track?.path || '')
  const id = track?.mid || track?.id || track?.key || `${track?.title || ''}|${track?.artist || ''}`
  // 落雪同一 mid 可能在不同平台指向不同歌曲，平台必须进入缓存键。
  return track?.source === 'lx' ? `${track?.platform || ''}|${String(id)}` : String(id)
}

/** @param {Track} track @param {string} quality */
function cacheKey(track, quality) {
  return `${track?.source || 'local'}|${cacheId(track)}|${quality || 'auto'}`
}

/** @param {string} key */
function readCached(key) {
  const hit = urlCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > URL_CACHE_TTL_MS) {
    urlCache.delete(key)
    return null
  }
  return hit.value
}

/** @param {string} key @param {ResolvedUrl} value */
function writeCached(key, value) {
  if (urlCache.size >= URL_CACHE_MAX) {
    const oldest = urlCache.keys().next().value
    if (oldest) urlCache.delete(oldest)
  }
  urlCache.set(key, { at: Date.now(), value })
}

/**
 * @param {Track} track
 * @param {AudioQuality | undefined} audioQuality
 * @param {number} [attempt]
 * @returns {Promise<ResolvedUrl>}
 */
async function resolveUrlInner(track, audioQuality, attempt = 0) {
  const api = ElectronAPI()
  if (!api) throw new Error('请在桌面应用中使用')
  const requested = audioQuality?.[String(track.source || '')]
  const quality = qualityForAttempt(track.source, requested, attempt)
  if (track.source === 'qq') {
    const res = await api.qqPlayUrl(track.mid, quality)
    if (!res?.ok || !res.url) throw new Error(res?.msg || '无法获取播放地址，可能需要登录或该歌曲无版权')
    return { url: res.url, quality: res.quality || quality }
  }
  if (track.source === 'lx') {
    const res = await api.lxPlayUrl(track, quality)
    // 落雪聚合只接受完整音频；即使主进程漏标 preview，这里也不把试听段交给播放器。
    if (!res?.ok || res.preview || !res.url) {
      throw new Error(res?.msg || '落雪聚合只接受完整音频，已跳过试听片段')
    }
    return { url: res.url, quality: res.quality || quality }
  }
  if (track.source === 'qishui') {
    const res = await api.qishuiPlayUrl(track, quality === 'high' ? 'high' : 'standard')
    if (!res?.ok || !res.url) throw new Error(res?.msg || '无法获取汽水播放地址')
    // 产品策略：汽水当前接受上游 30/60 秒试听文件，不跨源补整首；VIP 后上游
    // 返回完整文件时同一链路自然播放整首。preview=true 表示 url 本身是试听段，不能再按整首位置跳，否则会被 clamp 到文件末尾直接 ended。
    return {
      url: res.url,
      quality: res.quality || quality,
      clipStartMs: res.clipStartMs || 0,
      preview: Boolean(res.preview),
    }
  }
  if (track.source === 'netease') {
    let res = null
    try {
      res = await api.neteasePlayUrl(track.mid, quality)
    } catch (err) {
      res = { ok: false, msg: errorText(err) }
    }
    if (res?.ok && res.url) return { url: res.url, quality: res.quality || quality }
    // 官方接口对部分版权/下架曲目直接回“暂无可播放音源”，但落雪·网易仍能用
    // 同一个网易 songId 取到 CCNET/星海直链。这里做同平台兜底，不跨平台、不猜歌，避免“网易云里明明有这首歌，点进去却必失败”的体验断层。
    if (track.mid) {
      try {
        const lx = await api.lxPlayUrl(
          {
            source: 'lx',
            platform: 'wy',
            mid: track.mid,
            title: track.title,
            artist: track.artist,
            duration: track.duration,
            musicInfo: { platform: 'wy', mid: track.mid, songmid: track.mid },
          },
          quality === 'lossless' ? 'lossless' : 'standard',
        )
        if (lx?.ok && lx.url) return { url: lx.url, quality: lx.quality || quality }
      } catch {
        /* 兜底失败时保留官方错误信息 */
      }
    }
    throw new Error(res?.msg || '无法获取网易云播放地址，可能需要登录或歌曲无版权')
  }
  // 本地文件走自定义协议流式读取。
  // 整条路径 encodeURIComponent，文件名含 %/#/?/空格 等字符才不会被误当 URL 转义
  // 主进程 local-audio 协议解码后还原原始路径。仅接受盘符绝对路径；
  // UNC（\\server\share）会被协议层拒绝，避免把网络共享当本地文件读取。
  if (track.path) return { url: 'local-audio:///' + encodeURIComponent(String(track.path)) }
  throw new Error('缺少文件路径')
}

// 汽水车机可能直接给一段 30/60 秒试听文件（preview=true，clipStartMs 是整首歌里的位置）。
// 这种文件的媒体时间轴从 0 开始，不能再跳到 clipStartMs，否则会被 clamp 到末尾直接 ended。
/** @param {{ clipStartMs?: number, preview?: boolean } | null | undefined} source @param {number} mediaDurationSec */
export function isPreviewClip(source, mediaDurationSec) {
  const clipSec = Number(source?.clipStartMs) / 1000
  if (!(clipSec > 0)) return false
  if (source?.preview) return true
  const mediaSec = Number(mediaDurationSec)
  return Number.isFinite(mediaSec) && mediaSec > 0 && clipSec >= mediaSec - 1
}

/**
 * @param {Track} track
 * @param {AudioQuality | undefined} audioQuality
 * @param {number} [attempt]
 * @returns {Promise<ResolvedUrl>}
 */
export function resolveUrl(track, audioQuality, attempt = 0) {
  const requested = audioQuality?.[String(track.source || '')]
  const quality = qualityForAttempt(track.source, requested, attempt)
  const key = cacheKey(track, quality)
  if (attempt === 0) {
    // 先查磁盘缓存：同一首在线歌第二次播放应直接走本地文件，不再打音源接口。
    // IPC 异常（缓存关闭、索引未就绪）只当作没命中，继续原来的取流链路。
    return readAudioCache(track, quality).then((cached) => {
      if (cached) return cached
      const hit = readCached(key)
      if (hit) return hit
      const pending = urlInflight.get(key)
      if (pending) return pending
      return resolveWithNetwork(track, audioQuality, attempt, key)
    })
  }
  // 重试必须换新地址：上次缓存很可能就是坏边缘节点。
  urlCache.delete(key)
  return resolveWithNetwork(track, audioQuality, attempt, key)
}

/**
 * @param {Track} track
 * @param {AudioQuality | undefined} audioQuality
 * @param {number} attempt
 * @param {string} key
 */
function resolveWithNetwork(track, audioQuality, attempt, key) {
  const p = withTimeout(
    resolveUrlInner(track, audioQuality, attempt),
    track.source === 'lx'
      ? LX_RESOLVE_TIMEOUT_MS
      : track.source === 'netease'
        ? NETEASE_RESOLVE_TIMEOUT_MS
        : RESOLVE_TIMEOUT_MS,
  )
    .then((value) => {
      writeCached(key, value)
      return value
    })
    .finally(() => {
      if (urlInflight.get(key) === p) urlInflight.delete(key)
    })
  urlInflight.set(key, p)
  return p
}

// 媒体加载失败时清掉这首歌的所有缓存档位：坏边缘节点的地址不能再被复用。
// 同时让主进程删掉对应的音频缓存，避免下一次 attempt=0 又把坏文件喂回来。
/** @param {Track | null | undefined} track */
export function invalidateResolvedUrl(track) {
  if (!track) return
  const prefix = `${track.source || 'local'}|${cacheId(track)}|`
  for (const key of urlCache.keys()) {
    if (key.startsWith(prefix)) urlCache.delete(key)
  }
  if (canCacheTrack(track)) {
    Promise.resolve(ElectronAPI()?.invalidateCachedAudio?.(track)).catch(() => {})
  }
}
