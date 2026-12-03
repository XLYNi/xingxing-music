/*
 * 酷狗官方取流兜底与跨源匹配的纯函数。CCNET / 星海对酷狗经常超时，酷狗官方 tracker 是无登录态也能拿到 128k
 * 直链的公开接口；网络请求仍放在 lxsource，方便单测。
 */
const crypto = require('crypto')

const KUGOU_QUALITY_ORDER = Object.freeze({
  standard: ['hash', 'hash320', 'sqhash'],
  high: ['hash320', 'hash', 'sqhash'],
  lossless: ['sqhash', 'hash320', 'hash'],
})

/** @typedef {{ musicInfo?: { hash?: unknown, '320hash'?: unknown, hash320?: unknown, sqhash?: unknown, name?: unknown, singer?: unknown }, mid?: unknown, title?: unknown, artist?: unknown }} KugouTrack */
/** @typedef {{ extName?: unknown, bitRate?: unknown }} KugouTrackerBody */
/** @typedef {{ title?: unknown, artist?: unknown, mid?: string|number }} QqCandidate */

/**
 * @param {unknown} value
 */
function normalizeKugouHash(value) {
  const hash = String(value || '').trim()
  return /^[0-9a-f]{32}$/i.test(hash) ? hash : ''
}

/**
 * @param {KugouTrack} track
 * @param {string} [quality]
 */
function kugouHashes(track, quality = 'standard') {
  const info = track?.musicInfo || {}
  const values = {
    hash: normalizeKugouHash(info.hash || track?.mid),
    hash320: normalizeKugouHash(info['320hash'] || info.hash320),
    sqhash: normalizeKugouHash(info.sqhash),
  }
  const order = /** @type {Record<string, string[]>} */ (KUGOU_QUALITY_ORDER)[quality] || KUGOU_QUALITY_ORDER.standard
  /** @type {string[]} */
  const out = []
  const seen = new Set()
  /** @type {Record<string, string>} */
  const hashValues = values
  for (const key of order) {
    const hash = hashValues[key]
    const keyLower = hash.toLowerCase()
    if (!hash || seen.has(keyLower)) continue
    seen.add(keyLower)
    out.push(hash)
  }
  return out
}

/**
 * @param {unknown} hash
 */
function buildKugouTrackerUrl(hash) {
  const key = crypto.createHash('md5').update(String(hash) + 'kgcloudv2').digest('hex')
  return (
    'https://trackercdn.kugou.com/i/v2/?key=' +
    key +
    '&hash=' +
    encodeURIComponent(String(hash)) +
    '&br=hq&appid=1005&pid=2&cmd=25&behavior=play'
  )
}

/**
 * @param {KugouTrackerBody|undefined} body
 */
function qualityFromKugouTracker(body) {
  const format = String(body?.extName || '').trim().toLowerCase()
  const rawBitrate = Number(body?.bitRate) || 0
  // tracker 的 bitRate 单位是 bps（128023），UI 档位按 kbps 判断。
  const kbps = rawBitrate >= 1000 ? rawBitrate / 1000 : rawBitrate
  if (format === 'flac' || kbps >= 1000) return 'lossless'
  if (format === 'mp3' && kbps >= 320) return 'high'
  return 'standard'
}

/* tracker 返回的 CDN 是 http://fs*.tx.kugou.com；HTTPS 实测同样可用，统一升级可以避开 CSP 的 http 媒体限制，也避免混合内容被拦截。 */
/**
 * @param {unknown} raw
 */
function normalizeKugouPlayUrl(raw) {
  try {
    const u = new URL(String(raw || ''))
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    const host = u.hostname.toLowerCase()
    if (host !== 'kugou.com' && !host.endsWith('.kugou.com')) return ''
    // CCNET 偶尔把 https://www.kugou.com/song/#hash=xxx 当成播放地址返回，它是网页不是音频，必须在交给 <audio> 前拒绝，否则表现为“一直无法播放”。
    if (host === 'www.kugou.com' || host === 'kugou.com' || host === 'm.kugou.com') return ''
    if (u.protocol === 'http:') u.protocol = 'https:'
    return u.href
  } catch {
    return ''
  }
}

/**
 * @param {unknown} value
 */
function simplifyMatchText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[（(【[][\s\S]*?[）)】\]]/g, ' ')
    .replace(/\s*[-–—]\s*《[\s\S]*$/, ' ')
    .replace(/[\s\-_/·.,，、'’"“”!！?？:：;；()（）【】《》<>]+/g, '')
    .replace(/\[/g, '')
    .replace(/\]/g, '')
}

/**
 * @param {unknown} value
 */
function artistTokens(value) {
  return String(value || '')
    .split(/\s*(?:\/|&|、|,|，|feat\.?)\s*/i)
    .map(simplifyMatchText)
    .filter((x) => x && !/^(未知歌手|未知艺术家|群星|佚名|unknown)$/i.test(x))
}

/*
 * 酷狗无版权/付费曲目在官方接口常返回 status=2（所有 hash 都无直链）。这时用“歌名 + 歌手”精确匹配 QQ 官方曲库兜底，宁可放弃也不把另一首歌
 * 当成目标歌曲播放。
 */
/**
 * @param {QqCandidate[]|null|undefined} candidates
 * @param {KugouTrack} track
 */
function pickQqMatch(candidates, track) {
  const title = simplifyMatchText(track?.title || track?.musicInfo?.name)
  if (!title) return null
  const artists = artistTokens(track?.artist || track?.musicInfo?.singer)
  /** @type {{ item: QqCandidate, score: number }[]} */
  const ranked = []
  for (const item of candidates || []) {
    const candidateTitle = simplifyMatchText(item?.title)
    const candidateArtists = artistTokens(item?.artist)
    if (!candidateTitle) continue
    const titleMatch =
      candidateTitle === title ||
      (title.length >= 4 && (candidateTitle.includes(title) || title.includes(candidateTitle)))
    if (!titleMatch) continue
    let artistMatch = artists.length === 0
    if (!artistMatch) {
      artistMatch = artists.some((a) =>
        candidateArtists.some((b) => a === b || a.includes(b) || b.includes(a)),
      )
    }
    if (!artistMatch) continue
    let score = candidateTitle === title ? 3 : 1
    if (artists.some((a) => candidateArtists.some((b) => a === b))) score += 2
    if (!item?.mid) continue
    ranked.push({ item, score })
  }
  ranked.sort((a, b) => b.score - a.score)
  return ranked[0]?.item || null
}

module.exports = {
  KUGOU_QUALITY_ORDER,
  normalizeKugouHash,
  kugouHashes,
  buildKugouTrackerUrl,
  qualityFromKugouTracker,
  normalizeKugouPlayUrl,
  simplifyMatchText,
  pickQqMatch,
}
