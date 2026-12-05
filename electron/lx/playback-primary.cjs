/* 落雪主取流：官方直链优先，CCNET 次之，酷狗/酷我按平台兜底。 */
const { errorMessage } = require('../lib/errors.cjs')
const qqmusic = require('../qqmusic.cjs')
const neteaseSource = require('../netease-source.cjs')
const { withTimeout } = require('../lib/with-timeout.cjs')
const { toEngineQuality } = require('./quality.cjs')
const { getEngine } = require('./engine-runtime.cjs')
const { isPreviewDuration, durationFromSizeBytes } = require('./audio-integrity.cjs')
const { normalizeKugouPlayUrl } = require('./kugou.cjs')
const {
  getKuwoOfficialUrl,
  getKugouFallbackUrl,
} = require('./playback-official.cjs')
const {
  engineResultUrl,
  isDeadKwStreamUrl,
  isEncryptedKwUrl,
  inspectPlayUrlQuality,
  verifyKuwoPrimaryUrl,
  qualityFromProbe,
} = require('./playback-probe.cjs')

/** @typedef {import('./playback-probe.cjs').LxTrack} LxTrack */
/** @typedef {import('./playback-probe.cjs').PlayUrlResult} PlayUrlResult */

const NETEASE_QUALITY_FOR_LX = {
  standard: 'standard',
  high: 'exhigh',
  lossless: 'lossless',
}

/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
async function getPrimaryPlayUrl(track, requestedQuality) {
  const platform = track.platform || 'tx'
  // 落雪·网易的 mid 就是网易云 songId：先走官方直链，通常几十毫秒
  // CCNET 对 wy 冷启动可能 6s 才超时，官方失败再回落，成功时不再白等。
  if (platform === 'wy') {
    const id = track.musicInfo?.id || track.mid
    if (id) {
      try {
        const res = await withTimeout(
          neteaseSource.getPlayUrl(
            String(id),
            /** @type {Record<string, string>} */ (NETEASE_QUALITY_FOR_LX)[requestedQuality] ||
              'standard',
          ),
          3000,
          '网易官方取流超时',
        )
        // 网易官方会在 freeTrialInfo 里声明试听；落雪不走试听，继续让 CCNET / 星海
        // 尝试完整音源。三个官方入口本身的试听策略不受这里影响。
        // 有些响应没有 freeTrialInfo，但 size 只有试听段的体积，这里用
        // size + bitrate 再核一次，避免官方接口漏标。
        // 网易响应的 size 是字节、br 是 bps；直接按 kbps 换算会把整曲算成
        // 0.3 秒并按“试听”丢弃。单位归一交给 durationFromSizeBytes。
        const size = Number(res?.size) || 0
        const bitrate = Number(res?.bitrate) || 0
        const actualDurationSec = durationFromSizeBytes(size, bitrate)
        const preview =
          Boolean(res?.preview) || isPreviewDuration(actualDurationSec, Number(track?.duration) || 0)
        if (res?.ok && res.url && !preview) {
          return {
            ok: true,
            url: res.url,
            engine: 'netease-official',
            quality: res.quality || requestedQuality,
            verified: true,
          }
        }
      } catch {
        /* 官方直链不可用时继续走 CCNET / 星海 */
      }
    }
  }
  if (platform === 'tx') {
    const mid = track.musicInfo?.songmid || track.musicInfo?.id || track.mid
    if (mid) {
      try {
        const res = await withTimeout(qqmusic.getPlayUrl(String(mid), requestedQuality), 4000, 'QQ 官方取流超时')
        if (res?.ok && res.url && !res.preview) {
          // 落雪聚合要求完整曲目；QQ 官方响应没有稳定的试听标记，只能读头部
          // 用实际时长/Content-Length 判断。试听或探测失败就回落到 CCNET。
          const checked = await inspectPlayUrlQuality(res.url, track, {
            timeout: 2000,
            maxBytes: 32768,
          })
          if (checked.ok) {
            return {
              ok: true,
              url: checked.finalUrl || res.url,
              engine: 'qq-official',
              quality: res.quality || requestedQuality,
              verified: true,
            }
          }
        }
      } catch {
        /* 官方链路失败则回落到音源脚本 */
      }
    }
  }
  let engine
  try {
    engine = await getEngine('ccnet')
  } catch (err) {
    if (platform === 'kg') {
      return getKugouFallbackUrl(
        track,
        requestedQuality,
        'CCNET 初始化失败：' + errorMessage(err),
      )
    }
    throw err
  }
  if (!engine.platforms.includes(platform)) {
    if (platform === 'kg') {
      return getKugouFallbackUrl(track, requestedQuality, 'CCNET 不支持酷狗平台')
    }
    return { ok: false, msg: `音源脚本不支持平台 ${platform}` }
  }
  let res
  try {
    // QQ 的 CCNET 调用实测 10–13 秒才返回，且经常直接给 404 死链；3 秒内不出结果
    // 就交给编排层的酷狗同曲兜底（实测 250–600ms），比等满 6 秒再失败更划算。
    // 酷我的 CCNET 代理当前对所有档位回 400/502，2.5 秒足够确认不可用后转官方直链。
    const ccnetTimeout =
      platform === 'kg' ? 4500 : platform === 'tx' ? 3000 : platform === 'kw' ? 2500 : 6000
    res = await withTimeout(
      engine.call(platform, 'musicUrl', {
        type: toEngineQuality(requestedQuality),
        musicInfo: track.musicInfo || {},
      }),
      ccnetTimeout,
      'CCNET 取流超时',
    )
  } catch (err) {
    if (platform === 'kw') return getKuwoOfficialUrl(track, requestedQuality)
    if (platform === 'kg') {
      return getKugouFallbackUrl(track, requestedQuality, errorMessage(err) || 'CCNET 取流超时')
    }
    throw err
  }
  if (!res) {
    if (platform === 'kw') return getKuwoOfficialUrl(track, requestedQuality)
    if (platform === 'kg') return getKugouFallbackUrl(track, requestedQuality, 'CCNET 无响应')
    return { ok: false, msg: 'CCNET 无响应' }
  }
  if (!res.ok) {
    if (platform === 'kw') return getKuwoOfficialUrl(track, requestedQuality)
    if (platform === 'kg') {
      return getKugouFallbackUrl(track, requestedQuality, res.msg || 'CCNET 未返回播放链接')
    }
    return { ok: false, msg: res.msg || 'CCNET 未返回播放链接' }
  }
  const url = engineResultUrl(res.data)
  if (!/^https?:\/\//i.test(url)) {
    if (platform === 'kw') return getKuwoOfficialUrl(track, requestedQuality)
    if (platform === 'kg') {
      return getKugouFallbackUrl(track, requestedQuality, 'CCNET 未返回有效播放链接')
    }
    return { ok: false, msg: '音源未返回有效播放链接' }
  }
  if (platform === 'kw' && (isDeadKwStreamUrl(url) || isEncryptedKwUrl(url))) {
    // 引擎把“构造出 kwstream 地址”当成功，实际请求 400；.mgg 则是 Chromium
    // 无法解码的加密容器。两种情况都改用酷我官方 MP3 直链。
    return getKuwoOfficialUrl(track, requestedQuality)
  }
  if (platform === 'kw') {
    // CCNET 的酷我链接可能返回 48k AAC、502 或与请求档位不符；核对后再交给播放器。
    const check = await verifyKuwoPrimaryUrl(url, requestedQuality, track)
    if (!check.ok) {
      const official = await getKuwoOfficialUrl(track, requestedQuality)
      if (official.ok) return official
      return {
        ok: false,
        preview: Boolean(check.preview),
        msg: (check.msg || '酷我链接不可用') + '；' + (official.msg || '酷我官方暂无可用直链'),
      }
    }
    return {
      ok: true,
      url: check.actual?.finalUrl || url,
      engine: 'ccnet',
      quality: qualityFromProbe(check.actual),
      verified: true,
    }
  }
  if (platform === 'kg') {
    // 酷狗 CCNET 链接常见两种问题：http 混合内容被 CSP 拦、或地址实际 404/502。
    // 先升级到 https，再读头部确认真的能出流；失败就转官方 tracker / QQ 兜底。
    const fixed = normalizeKugouPlayUrl(url)
    if (!fixed) {
      return getKugouFallbackUrl(track, requestedQuality, 'CCNET 返回了非酷狗播放地址')
    }
    const check = await inspectPlayUrlQuality(fixed, track, { timeout: 2000, maxBytes: 32768 })
    if (!check.ok) {
      return getKugouFallbackUrl(track, requestedQuality, 'CCNET 酷狗链接不可用：' + check.msg)
    }
    return { ok: true, url: fixed, engine: 'ccnet', quality: qualityFromProbe(check), verified: true }
  }
  if (platform === 'wy') {
    // 网易官方直链失败后，CCNET 偶尔会回 175.27.166.236/wy/wy.php 这类代理
    // 它对已下架曲目实际是 404，但脚本仍当成功，播放器只会反复报错。
    // 先探测真实响应，死链立刻交给星海兜底，而不是把坏地址交给 <audio>。
    const check = await inspectPlayUrlQuality(url, track, { timeout: 2000, maxBytes: 32768 })
    if (!check.ok) {
      return { ok: false, msg: 'CCNET 网易链接不可用：' + (check.msg || '探测失败') }
    }
    return {
      ok: true,
      url: check.finalUrl || url,
      engine: 'ccnet',
      quality: qualityFromProbe(check),
      verified: true,
    }
  }
  // 脚本只返回 URL，不返回实际码率/编码；这里只记录“请求档位”，不当成实际档位。
  // 但落雪不接受试听，仍需读一次头部确认实际时长。
  const check = await inspectPlayUrlQuality(url, track, { timeout: 2000, maxBytes: 32768 })
  if (!check.ok) {
    return {
      ok: false,
      preview: Boolean(check.preview),
      msg: 'CCNET 链接不可用：' + (check.msg || '探测失败'),
    }
  }
  return {
    ok: true,
    url: check.finalUrl || url,
    engine: 'ccnet',
    quality: requestedQuality,
    verified: true,
  }
}
module.exports = { getPrimaryPlayUrl }