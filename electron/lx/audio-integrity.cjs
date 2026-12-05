/*
 * 落雪音源 · 完整音频校验
 *
 * 落雪聚合只接受完整曲目，不能把上游的 30/60 秒试听文件当成整首交给播放器。
 * 上游脚本有时只给一条 URL，不声明 preview；这里从音频头、容器时长或
 * Content-Length 估算真实时长，再和曲目 duration 对比，作为最后一道闸门。
 */

const PREVIEW_MAX_RATIO = 0.7
const PREVIEW_MIN_GAP_SEC = 15
const MIN_CHECK_DURATION_SEC = 45

const MP3_BITRATES = {
  1: {
    1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  },
  2: {
    1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  },
}

const MP3_SAMPLE_RATES = {
  3: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  0: [11025, 12000, 8000],
}

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
]

/** @typedef {{ offset: number, version: number, layer: number, bitrate: number, sampleRate: number, padding: number, frameSize: number, samplesPerFrame: number }} Mp3FrameHeader */

/**
 * @param {Buffer} buffer
 */
function parseFlacDuration(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 42) return 0
  if (buffer.subarray(0, 4).toString('latin1') !== 'fLaC') return 0
  let offset = 4
  while (offset + 4 <= buffer.length) {
    const header = buffer[offset]
    const type = header & 0x7f
    const last = (header & 0x80) !== 0
    const length = (buffer[offset + 1] << 16) | (buffer[offset + 2] << 8) | buffer[offset + 3]
    const dataStart = offset + 4
    if (type === 0 && length >= 34 && dataStart + 34 <= buffer.length) {
      const data = buffer.subarray(dataStart, dataStart + 34)
      const sampleRate = (data[10] << 12) | (data[11] << 4) | (data[12] >> 4)
      const totalSamples =
        (data[13] & 0x0f) * 2 ** 32 + data[14] * 2 ** 24 + data[15] * 2 ** 16 + data[16] * 2 ** 8 + data[17]
      return sampleRate > 0 ? totalSamples / sampleRate : 0
    }
    if (last) break
    offset = dataStart + length
  }
  return 0
}

/**
 * @param {Buffer} buffer
 * @param {number} offset
 * @returns {Mp3FrameHeader|null}
 */
function readMp3FrameHeader(buffer, offset) {
  if (offset + 4 > buffer.length) return null
  if (buffer[offset] !== 0xff || (buffer[offset + 1] & 0xe0) !== 0xe0) return null
  const version = (buffer[offset + 1] >> 3) & 3
  const layer = (buffer[offset + 1] >> 1) & 3
  const bitrateIndex = (buffer[offset + 2] >> 4) & 0x0f
  const sampleRateIndex = (buffer[offset + 2] >> 2) & 3
  const padding = (buffer[offset + 2] >> 1) & 1
  if (version === 1 || layer === 0 || bitrateIndex === 0 || bitrateIndex === 15) return null
  if (sampleRateIndex === 3) return null
  const versionKey = version === 3 ? 1 : 2
  const layerKey = layer === 3 ? 1 : layer === 2 ? 2 : 3
  const bitrate = MP3_BITRATES[versionKey]?.[layerKey]?.[bitrateIndex] || 0
  const sampleRate = /** @type {Record<number, number[]>} */ (MP3_SAMPLE_RATES)[version]?.[sampleRateIndex] || 0
  if (!bitrate || !sampleRate) return null
  const samplesPerFrame = layer === 3 ? 384 : layer === 1 && version !== 3 ? 576 : 1152
  const frameSize =
    layer === 3
      ? Math.floor(((12 * bitrate * 1000) / sampleRate + padding) * 4)
      : Math.floor(((layer === 1 && version !== 3 ? 72 : 144) * bitrate * 1000) / sampleRate + padding)
  if (frameSize <= 0) return null
  return { offset, version, layer, bitrate, sampleRate, padding, frameSize, samplesPerFrame }
}

/**
 * @param {Buffer} buffer
 */
function findMp3Frame(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null
  let offset = 0
  if (buffer.length >= 10 && buffer.subarray(0, 3).toString('latin1') === 'ID3') {
    const size =
      ((buffer[6] & 0x7f) << 21) | ((buffer[7] & 0x7f) << 14) | ((buffer[8] & 0x7f) << 7) | (buffer[9] & 0x7f)
    offset = Math.min(10 + size, buffer.length - 4)
  }
  const limit = Math.min(buffer.length - 4, offset + 8192)
  for (let i = offset; i < limit; i += 1) {
    const frame = readMp3FrameHeader(buffer, i)
    if (frame) return frame
  }
  return null
}

/**
 * @param {Buffer} buffer
 * @param {number} contentLength
 */
function parseMp3Duration(buffer, contentLength) {
  const first = findMp3Frame(buffer)
  if (!first) return 0
  // Xing/Info 只可能出现在第一帧的 payload 里；限制搜索边界，避免把后面
  // 音频数据里偶然出现的同名字符串误当成 VBR 头。
  const frameEnd = first.offset + first.frameSize
  const xingAt = buffer.indexOf('Xing', first.offset)
  const infoAt = buffer.indexOf('Info', first.offset)
  const xingOffset = xingAt >= 0 && xingAt < frameEnd ? xingAt : -1
  const infoOffset = xingOffset >= 0 ? xingOffset : infoAt >= 0 && infoAt < frameEnd ? infoAt : -1
  if (infoOffset >= 0 && infoOffset + 12 <= buffer.length) {
    const flags = buffer.readUInt32BE(infoOffset + 4)
    if (flags & 1) {
      const frames = buffer.readUInt32BE(infoOffset + 8)
      if (frames > 0) return (frames * first.samplesPerFrame) / first.sampleRate
    }
  }
  // 没有 Xing/Info 时，用连续帧的平均码率估算；只看第一帧会被 VBR 的
  // 高码率首帧带偏，反而把完整曲目误判成试听。
  let offset = first.offset
  let totalBytes = 0
  let totalSamples = 0
  let frames = 0
  while (offset + 4 <= buffer.length && frames < 256) {
    const frame = readMp3FrameHeader(buffer, offset)
    if (!frame) break
    totalBytes += frame.frameSize
    totalSamples += frame.samplesPerFrame
    frames += 1
    offset += frame.frameSize
  }
  if (!frames || !totalSamples) return 0
  const scannedDuration = totalSamples / first.sampleRate
  const averageBitrate = scannedDuration > 0 ? (totalBytes * 8) / scannedDuration / 1000 : 0
  const bitrate = averageBitrate > 0 ? averageBitrate : first.bitrate
  const totalBytesAll = Number(contentLength) || 0
  if (totalBytesAll <= first.offset) return 0
  return ((totalBytesAll - first.offset) * 8) / (bitrate * 1000)
}

/**
 * @param {Buffer} buffer
 */
function parseAdtsBitrate(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 7) return 0
  for (let i = 0; i < Math.min(buffer.length - 7, 4096); i += 1) {
    if (buffer[i] !== 0xff || (buffer[i + 1] & 0xf0) !== 0xf0) continue
    if ((buffer[i + 1] & 0x06) !== 0) continue
    const sampleRate = AAC_SAMPLE_RATES[(buffer[i + 2] >> 2) & 0x0f]
    const frameLength = ((buffer[i + 3] & 0x03) << 11) | (buffer[i + 4] << 3) | (buffer[i + 5] >> 5)
    const samples = 1024 * ((buffer[i + 6] & 0x03) + 1)
    if (sampleRate > 0 && frameLength > 0 && samples > 0) {
      return (frameLength * 8 * sampleRate) / samples / 1000
    }
  }
  return 0
}

/**
 * @param {Buffer} buffer
 */
function parseMp4Duration(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return 0
  const index = buffer.indexOf('mvhd')
  if (index < 4) return 0
  const boxSize = buffer.readUInt32BE(index - 4)
  if (boxSize < 20) return 0
  const version = buffer[index + 4]
  if (version === 0 && index + 24 <= buffer.length) {
    const timescale = buffer.readUInt32BE(index + 16)
    const duration = buffer.readUInt32BE(index + 20)
    return timescale > 0 ? duration / timescale : 0
  }
  if (version === 1 && index + 36 <= buffer.length) {
    const timescale = buffer.readUInt32BE(index + 24)
    const duration = Number(buffer.readBigUInt64BE(index + 28))
    return timescale > 0 ? duration / timescale : 0
  }
  return 0
}

/**
 * @param {{ head?: Buffer, format?: string, bitrate?: number, contentLength?: number }} [opts]
 */
function estimateAudioDurationSec({ head, format, bitrate, contentLength } = {}) {
  const bytes = Number(contentLength) || 0
  const kbps = Number(bitrate) || 0
  if (!head) return kbps > 0 && bytes > 0 ? (bytes * 8) / (kbps * 1000) : 0
  let duration = 0
  if (format === 'flac') duration = parseFlacDuration(head)
  else if (format === 'mp3') duration = parseMp3Duration(head, bytes)
  else if (format === 'mp4') duration = parseMp4Duration(head)
  else if (format === 'aac') {
    const actualBitrate = kbps || parseAdtsBitrate(head)
    if (actualBitrate > 0 && bytes > 0) duration = (bytes * 8) / (actualBitrate * 1000)
  }
  if (!duration && kbps > 0 && bytes > 0) duration = (bytes * 8) / (kbps * 1000)
  return duration
}

/**
 * 由文件字节数与比特率推时长。
 *
 * 上游给比特率的单位不统一：网易 `br` 是 bps（如 256003），音频头解析出的是
 * kbps（如 320）。统一按量级判断——>10000 视为 bps，否则视为 kbps——避免把
 * 8.7MB / 256kbps 的整曲算成 0.3 秒，进而被 isPreviewDuration 当成试听丢弃。
 * @param {number} sizeBytes
 * @param {number} bitrate
 */
function durationFromSizeBytes(sizeBytes, bitrate) {
  const bytes = Number(sizeBytes) || 0
  const rate = Number(bitrate) || 0
  if (bytes <= 0 || rate <= 0) return 0
  const bitsPerSecond = rate > 10000 ? rate : rate * 1000
  return (bytes * 8) / bitsPerSecond
}

/**
 * @param {number} actualSec
 * @param {number} expectedSec
 */
function isPreviewDuration(actualSec, expectedSec) {
  const actual = Number(actualSec) || 0
  const expected = Number(expectedSec) || 0
  if (actual <= 0 || expected < MIN_CHECK_DURATION_SEC) return false
  return actual + PREVIEW_MIN_GAP_SEC < expected && actual < expected * PREVIEW_MAX_RATIO
}

/**
 * @param {number} seconds
 */
function describeDuration(seconds) {
  const value = Number(seconds) || 0
  return value > 0 ? `${Math.round(value)} 秒` : '未知时长'
}

/**
 * @param {{ actualDurationSec?: number, expectedDurationSec?: number }} [opts]
 */
function describePreview({ actualDurationSec, expectedDurationSec } = {}) {
  return `落雪聚合只接受完整音频：检测到约 ${describeDuration(
    Number(actualDurationSec) || 0,
  )} 的试听片段（曲目约 ${describeDuration(Number(expectedDurationSec) || 0)}），已跳过`
}

module.exports = {
  durationFromSizeBytes,
  estimateAudioDurationSec,
  isPreviewDuration,
  describePreview,
  parseFlacDuration,
  parseMp3Duration,
  parseAdtsBitrate,
  parseMp4Duration,
  readMp3FrameHeader,
}
