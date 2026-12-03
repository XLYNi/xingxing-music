/*
 * 音质菜单里每个档位的实际文件大小。取值方式和各音源的能力对齐，不统一造假：- 网易云 player/url 响应本身带 size / br，直接用，不再多发请求；- QQ 音乐、落雪、汽水只回直链，按直链
 * HEAD 一次读 Content-Length；- 汽水如果请求 high 但上游回退到 standard，不能把 standard 的体积冒充成 high。结果按 source:id:quality
 * 缓存（成功 10 分钟、失败 60 秒），菜单反复开关不重复打接口。
 */
const { probeFileSize } = require('./lib/media-size.cjs')
const { withTimeoutOrNull } = require('./lib/with-timeout.cjs')
const qqmusic = require('./qqmusic.cjs')
const neteaseSource = require('./netease-source.cjs')
const lxsource = require('./lxsource.cjs')
const qishuiSource = require('./qishui-source.cjs')

const OK_TTL = 10 * 60 * 1000
const MISS_TTL = 60 * 1000
const CACHE_MAX = 240
// 单档最多等 8 秒：落雪要走 CCNET → 酷我官方 → 星海兜底，不能把整个菜单拖死。
const PER_QUALITY_TIMEOUT = 8000
const SUPPORTED = new Set(['qq', 'netease', 'lx', 'qishui'])
// 汽水车机接口可能把 standard 请求直接升到 high；只拒绝“请求更高、实际更低”，不拒绝“请求较低、上游给了更好的文件”，否则标准档会误显示成没有体积。
const QISHUI_QUALITY_RANK = { standard: 0, high: 1, lossless: 2, hires: 3 }
const PROBE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
}

/** @typedef {{ bytes: number, bitrate: number, format: string }} QualitySize */
/** @typedef {{ mid?: string|number, id?: string|number }} QualityTrack */

/** @type {Map<string, { value: QualitySize|null, expires: number }>} */
const cache = new Map()

/**
 * @param {string} key
 * @returns {{ hit: boolean, value: QualitySize|null }}
 */
function cacheGet(key) {
  const entry = cache.get(key)
  if (!entry) return { hit: false, value: null }
  if (entry.expires <= Date.now()) {
    cache.delete(key)
    return { hit: false, value: null }
  }
  return { hit: true, value: entry.value }
}

/**
 * @param {string} key
 * @param {QualitySize|null} value
 * @param {number} ttl
 */
function cacheSet(key, value, ttl) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest) cache.delete(oldest)
  }
  cache.set(key, { value, expires: Date.now() + ttl })
}

/**
 * @param {string} source
 * @param {QualityTrack} track
 * @param {string} quality
 */
async function resolveSize(source, track, quality) {
  if (source === 'netease') {
    const res = await neteaseSource.getPlayUrl(String(track?.mid || ''), quality)
    if (!res?.ok || !res.url) return null
    const bytes = Number(res.size) || (await probeFileSize(res.url, { headers: PROBE_HEADERS }))
    return { bytes, bitrate: Number(res.bitrate) || 0, format: res.format || '' }
  }
  if (source === 'qq') {
    const res = await qqmusic.getPlayUrl(String(track?.mid || ''), quality)
    if (!res?.ok || !res.url) return null
    const bytes = await probeFileSize(res.url, {
      headers: { ...PROBE_HEADERS, Referer: 'https://y.qq.com/' },
    })
    return { bytes, bitrate: 0, format: '' }
  }
  if (source === 'lx') {
    const res = await lxsource.getPlayUrl(track, quality)
    if (!res?.ok || !res.url) return null
    const bytes = await probeFileSize(res.url, { headers: PROBE_HEADERS })
    return { bytes, bitrate: 0, format: '' }
  }
  if (source === 'qishui') {
    const res = await qishuiSource.getPlayUrl(track, quality)
    if (!res?.ok || !res.url) return null
    // 汽水 high 不是每首都真有；上游回退到更低档时不显示体积，否则菜单会把同一个 standard 文件当成 high 的体积。
    const actualRank = /** @type {Record<string, number>} */ (QISHUI_QUALITY_RANK)[String(res.quality || '')]
    const wantRank = /** @type {Record<string, number>} */ (QISHUI_QUALITY_RANK)[quality]
    if (Number.isFinite(actualRank) && Number.isFinite(wantRank) && actualRank < wantRank) return null
    // 汽水冷启动要同时连两个 CDN 边缘，默认 4s 超时偶尔会把已拿到的档位误判成 0
    // 这里给 5s，并在 0 时重试一次同一档，仍受外层 12s 总超时保护。
    let bytes = await probeFileSize(res.url, { headers: PROBE_HEADERS, timeout: 5000 })
    if (!bytes) bytes = await probeFileSize(res.url, { headers: PROBE_HEADERS, timeout: 5000 })
    return { bytes, bitrate: 0, format: '' }
  }
  return null
}

/** @typedef {{ isMainContentSender?: (event: import('electron').IpcMainInvokeEvent) => boolean }} QualitySizesDeps */

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {QualitySizesDeps} [deps]
 */
function register(ipcMain, { isMainContentSender } = {}) {
  ipcMain.handle(
    'audio-quality-sizes',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: { source?: unknown, track?: QualityTrack, qualities?: unknown }) => Promise<{ ok: boolean, msg?: string, sizes: Record<string, QualitySize|null> }>} */
    async (event, { source, track, qualities } = {}) => {
      if (typeof isMainContentSender === 'function' && !isMainContentSender(event))
        return { ok: false, msg: '无权访问', sizes: {} }
      const list = Array.isArray(qualities)
        ? qualities
            .filter((q) => typeof q === 'string' && q)
            .map((q) => String(q))
            .slice(0, 6)
        : []
      if (!source || !track || !list.length) {
        return { ok: false, msg: '缺少音源、歌曲或档位', sizes: {} }
      }
      if (!SUPPORTED.has(String(source))) {
        return { ok: false, msg: '该音源没有多档音质', sizes: {} }
      }
      const id = String(track.mid || track.id || '')
      /** @type {Record<string, QualitySize|null>} */
      const sizes = {}
      await Promise.all(
        list.map(async (quality) => {
          const key = `${source}:${id}:${quality}`
          const cached = cacheGet(key)
          if (cached.hit) {
            sizes[quality] = cached.value
            return
          }
          let value = null
          try {
            // 汽水冷启动偶尔要多等一趟 CDN 连接；给 12s，其他源仍保持 8s。
            const timeout = source === 'qishui' ? 12000 : PER_QUALITY_TIMEOUT
            value = await withTimeoutOrNull(resolveSize(String(source), track, quality), timeout)
          } catch {
            value = null
          }
          if (value && value.bytes > 0) {
            const normalized = {
              bytes: value.bytes,
              bitrate: value.bitrate || 0,
              format: value.format || '',
            }
            cacheSet(key, normalized, OK_TTL)
            sizes[quality] = normalized
          } else {
            cacheSet(key, null, MISS_TTL)
            sizes[quality] = null
          }
        }),
      )
      return { ok: true, sizes }
    },
  )
}

module.exports = { register, resolveSize }
