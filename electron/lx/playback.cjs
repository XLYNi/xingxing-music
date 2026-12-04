/*
 * 落雪音源 · 播放地址
 *
 * 取流顺序：官方直链（网易/QQ）→ CCNET 引擎 → 酷我/酷狗官方兜底 → 星海备用源。
 * 每个链接交给播放器前都经过 SSRF 白名单与音频头部探测，避免把 HTML、加密容器
 * 或已失效的代理地址当成音频。
 */
const {
  isAllowedPlaybackHost,
  isDeadKwStreamUrl,
  isEncryptedKwUrl,
  probeAudioHead,
  qualityFromProbe,
} = require('./playback-probe.cjs')
const { getPlayUrl, getCustomPlayUrl } = require('./playback-source.cjs')

module.exports = {
  getPlayUrl,
  getCustomPlayUrl,
  isAllowedPlaybackHost,
  isDeadKwStreamUrl,
  isEncryptedKwUrl,
  probeAudioHead,
  qualityFromProbe,
}
