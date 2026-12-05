/*
 * 酷我官方取流兜底：CCNET 的 kwstream 代理当前会对所有档位返回 HTTP 400，这里直接走酷我官方移动端 convert_url 接口，并校验返回的实际码率/格式。只做纯函数，网络请求留在
 * lxsource，方便单测。
 */
const KUWO_QUALITY_TO_BR = Object.freeze({
  standard: '128kmp3',
  high: '320kmp3',
  lossless: '2000kflac',
})

const KUWO_QUALITY_LABEL = Object.freeze({
  standard: '标准',
  high: '高品质',
  lossless: '无损',
})

/** @typedef {{ bitrate?: unknown, format?: unknown }} KuwoQualityData */
/** @typedef {{ musicInfo?: { rid?: string|number, id?: string|number }, mid?: string|number }} KuwoTrack */
/** @typedef {{ ok?: boolean, format?: unknown, bitrate?: unknown }} KuwoProbeInfo */

/*
 * 酷我搜索接口给的是 web_albumpic_short（例如 120/72/30/1353970321.jpg），不是可直接使用的 URL。官方 CDN 同一路径把首段尺寸换成 300 即可拿到 300px
 * 专辑封面，实测 200 / image/jpeg；卡片和列表都能直接用。
 */
/**
 * @param {string|undefined} short
 * @param {number} [size]
 */
function kuwoAlbumCover(short, size = 300) {
  const raw = String(short || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw)
      u.protocol = 'https:'
      return u.href
    } catch {
      return ''
    }
  }
  const path = raw.replace(/^\/+/, '')
  const parts = path.split('/')
  if (!parts.length || !parts[parts.length - 1]) return ''
  if (/^\d+$/.test(parts[0])) parts[0] = String(size)
  return 'https://img1.kuwo.cn/star/albumcover/' + parts.join('/')
}

/**
 * @param {KuwoTrack} track
 */
function normalizeKuwoRid(track) {
  const raw = track?.musicInfo?.rid ?? track?.musicInfo?.id ?? track?.mid ?? ''
  const rid = String(raw)
    .trim()
    .replace(/^MUSIC_/i, '')
  return /^\d+$/.test(rid) ? rid : ''
}

/**
 * @param {string} quality
 */
function toKuwoBr(quality) {
  return /** @type {Record<string, string>} */ (KUWO_QUALITY_TO_BR)[quality] || KUWO_QUALITY_TO_BR.standard
}

/**
 * @param {string|number} rid
 * @param {string|number} br
 */
function buildKuwoApiUrl(rid, br) {
  return (
    'https://mobi.kuwo.cn/mobi.s?f=web&rid=' +
    encodeURIComponent(String(rid)) +
    '&br=' +
    encodeURIComponent(String(br)) +
    '&source=jiakong&type=convert_url_with_sign&surl=1'
  )
}

/**
 * @param {KuwoQualityData|undefined} data
 */
function describeKuwoQuality(data) {
  const bitrate = Number(data?.bitrate) || 0
  const format = String(data?.format || '')
    .trim()
    .toLowerCase()
  if (!bitrate && !format) return '未知码率'
  return `${bitrate || '未知'}kbps ${format || '未知格式'}`
}

/**
 * @param {string} quality
 * @param {KuwoQualityData|undefined} data
 */
function kuwoQualityMeets(quality, data) {
  const bitrate = Number(data?.bitrate) || 0
  const format = String(data?.format || '')
    .trim()
    .toLowerCase()
  if (format === 'flac') return true
  if (quality === 'standard') return bitrate >= 128
  if (quality === 'high') return bitrate >= 320
  return bitrate >= 1000
}

/**
 * 官方接口实际给出的档位。用于「请求 320k、官方只有 128k」时降级接收：
 * 原逻辑直接判失败，渲染层还会再用 standard 重试一次，用户白等一整轮。
 * 低于 96kbps 或码率明显异常（如 1kbps 的脏数据）仍返回空串，不接受。
 * @param {KuwoQualityData|undefined} data
 */
function kuwoActualQuality(data) {
  const bitrate = Number(data?.bitrate) || 0
  const format = String(data?.format || '')
    .trim()
    .toLowerCase()
  if (format === 'flac') return 'lossless'
  if (bitrate >= 320) return 'high'
  if (bitrate >= 96) return 'standard'
  return ''
}

/**
 * @param {string} quality
 */
function kuwoQualityLabel(quality) {
  return /** @type {Record<string, string>} */ (KUWO_QUALITY_LABEL)[quality] || KUWO_QUALITY_LABEL.standard
}

const MP3_BITRATE_TABLE = Object.freeze({
  mpeg1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  mpeg2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
})

/* 只读音频头部，判断真实格式和码率。CCNET 对酷我只返回一条 URL，不保证它按请求档位给流，所以必须在主进程落地前核对。 */
/**
 * @param {Buffer} buffer
 */
function inspectAudioHead(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    return { format: 'unknown', bitrate: 0 }
  }
  if (buffer.subarray(0, 4).toString('latin1') === 'fLaC') {
    return { format: 'flac', bitrate: 0 }
  }
  if (buffer.subarray(0, 4).toString('latin1') === 'OggS') {
    return { format: 'ogg', bitrate: 0 }
  }
  // MP4/M4A：ftyp 通常在偏移 4；码率需要结合 Content-Length 和曲目时长估算。
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('latin1') === 'ftyp') {
    return { format: 'mp4', bitrate: 0 }
  }
  let offset = 0
  if (buffer.length >= 10 && buffer.subarray(0, 3).toString('latin1') === 'ID3') {
    const size =
      ((buffer[6] & 0x7f) << 21) | ((buffer[7] & 0x7f) << 14) | ((buffer[8] & 0x7f) << 7) | (buffer[9] & 0x7f)
    offset = Math.min(10 + size, buffer.length - 4)
  }
  for (let i = offset; i < Math.min(buffer.length - 4, offset + 4096); i += 1) {
    // ADTS AAC：12 位同步字，layer 固定为 00。
    if (buffer[i] === 0xff && (buffer[i + 1] & 0xf0) === 0xf0 && (buffer[i + 1] & 0x06) === 0) {
      return { format: 'aac', bitrate: 0 }
    }
    if (buffer[i] !== 0xff || (buffer[i + 1] & 0xe0) !== 0xe0) continue
    const version = (buffer[i + 1] >> 3) & 3
    const layer = (buffer[i + 1] >> 1) & 3
    const bitrateIndex = (buffer[i + 2] >> 4) & 15
    const sampleRateIndex = (buffer[i + 2] >> 2) & 3
    if (version === 1 || layer === 0 || bitrateIndex === 0 || bitrateIndex === 15) continue
    if (sampleRateIndex === 3) continue
    const table = version === 3 ? MP3_BITRATE_TABLE.mpeg1 : MP3_BITRATE_TABLE.mpeg2
    return { format: 'mp3', bitrate: table[bitrateIndex] || 0 }
  }
  return { format: 'unknown', bitrate: 0 }
}

/**
 * @param {string|number|undefined} contentLength
 * @param {string|number|undefined} durationSec
 */
function estimateBitrate(contentLength, durationSec) {
  const bytes = Number(contentLength) || 0
  const seconds = Number(durationSec) || 0
  if (!bytes || !seconds) return 0
  return Math.round((bytes * 8) / seconds / 1000)
}

/* CCNET 的 URL 没了官方接口的 bitrate/format 字段，只能靠头部探测。standard 也要求至少 128k，避免把 48k AAC 当成标准档。 */
/**
 * @param {string} quality
 * @param {KuwoProbeInfo|undefined} info
 */
function kuwoProbeMeets(quality, info) {
  if (!info || !info.ok) return false
  const format = String(info.format || '').toLowerCase()
  const bitrate = Number(info.bitrate) || 0
  if (format === 'flac') return true
  if (quality === 'standard') return bitrate >= 128
  if (quality === 'high') return bitrate >= 320
  return bitrate >= 1000
}

module.exports = {
  KUWO_QUALITY_TO_BR,
  kuwoAlbumCover,
  normalizeKuwoRid,
  toKuwoBr,
  buildKuwoApiUrl,
  describeKuwoQuality,
  kuwoQualityMeets,
  kuwoActualQuality,
  kuwoQualityLabel,
  inspectAudioHead,
  estimateBitrate,
  kuwoProbeMeets,
}
