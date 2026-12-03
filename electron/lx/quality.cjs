/*
 * 落雪聚合的 UI 音质档位 → 各 LX 音源引擎实际接受的 type 值。这里只做白名单收敛，不把渲染层传来的任意字符串直接塞进第三方脚本。UI 只暴露三档；旧数据里的引擎原值（128k/320k/flac
 * 等）也兼容映射。
 */
const LX_QUALITY_TO_ENGINE = Object.freeze({
  standard: '128k',
  high: '320k',
  lossless: 'flac',
})

const LX_QUALITY_DEFAULT = 'standard'

const LX_QUALITY_ALIASES = Object.freeze({
  standard: 'standard',
  '128k': 'standard',
  high: 'high',
  '192k': 'high',
  '320k': 'high',
  lossless: 'lossless',
  flac: 'lossless',
  flac24bit: 'lossless',
  hires: 'lossless',
  atmos: 'lossless',
  master: 'lossless',
})

/** @param {unknown} value */
function normalizeLxQuality(value) {
  if (typeof value !== 'string') return LX_QUALITY_DEFAULT
  return (
    /** @type {Record<string, string>} */ (LX_QUALITY_ALIASES)[value.toLowerCase()] ||
    LX_QUALITY_DEFAULT
  )
}

/** @param {unknown} value */
function toEngineQuality(value) {
  return /** @type {Record<string, string>} */ (LX_QUALITY_TO_ENGINE)[normalizeLxQuality(value)]
}

module.exports = {
  LX_QUALITY_TO_ENGINE,
  LX_QUALITY_DEFAULT,
  normalizeLxQuality,
  toEngineQuality,
}
