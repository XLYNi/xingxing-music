/**
 * 设置页共享展示常量
 */
import { AUDIO_QUALITY_OPTIONS } from '../../lib/audioQuality.ts'

export const QUALITY_ITEMS = {
  qq: AUDIO_QUALITY_OPTIONS.qq.map(({ value, label }) => /** @type {[string, string]} */ ([value, label])),
  netease: AUDIO_QUALITY_OPTIONS.netease.map(
    ({ value, label }) => /** @type {[string, string]} */ ([value, label]),
  ),
  lx: AUDIO_QUALITY_OPTIONS.lx.map(({ value, label }) => /** @type {[string, string]} */ ([value, label])),
  qishui: AUDIO_QUALITY_OPTIONS.qishui.map(
    ({ value, label }) => /** @type {[string, string]} */ ([value, label]),
  ),
}

export const LX_SOURCE_LABELS = {
  tx: 'QQ 音乐',
  wy: '网易云音乐',
  kw: '酷我音乐',
  kg: '酷狗音乐',
}

// iOS 27 的 Liquid Glass 是一条连续档位：左端最清澈，右端最着色/最厚重，中间为默认。
/** @param {number} v */
export function glassLabel(v) {
  if (v <= 0.18) return '极清'
  if (v < 0.42) return '清澈'
  if (v <= 0.58) return '默认'
  if (v < 0.82) return '着色'
  return '浓厚'
}

/** @typedef {{ ok?: boolean, error?: string, currentVersion?: string, latestVersion?: string, updateAvailable?: boolean, contentChanged?: boolean, latestSha256?: string }} EngineStatus */

/** @param {EngineStatus} engine */
export function updateEngineStatus(engine) {
  if (!engine?.ok) return `检查失败（${engine?.error || '未知错误'}）`
  const current = engine.currentVersion || '未知'
  const latest = engine.latestVersion || '未知'
  if (!engine.updateAvailable) {
    return engine.contentChanged
      ? `版本同为 ${latest}，但远端内容与本地不同；未替换`
      : `已是最新（${current}）`
  }
  const hash = engine.latestSha256 ? ` · SHA-256 ${engine.latestSha256.slice(0, 12)}…` : ''
  return `发现 ${latest}，当前 ${current}${hash}；可复制链接手动处理`
}
