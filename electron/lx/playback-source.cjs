/* 落雪取流编排：主源 → 自定义源 → 星海备用源，并统一校验完整音频。 */
const { errorMessage } = require('../lib/errors.cjs')
const { withTimeout } = require('../lib/with-timeout.cjs')
const { normalizeLxQuality, toEngineQuality } = require('./quality.cjs')
const { getSecondaryEngine } = require('./engines.cjs')
const { ensureSecondaryScript, getEngine } = require('./engine-runtime.cjs')
const customEngines = require('./custom-engines.cjs')
const {
  engineResultUrl,
  inspectPlayUrlQuality,
  verifyPlayUrlQuality,
  logPlayUrl,
} = require('./playback-probe.cjs')
const { getPrimaryPlayUrl } = require('./playback-primary.cjs')

/** @typedef {import('./playback-probe.cjs').LxTrack} LxTrack */
/** @typedef {import('./playback-probe.cjs').PlayUrlResult} PlayUrlResult */
/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
async function getSecondaryPlayUrl(track, requestedQuality) {
  const secondary = getSecondaryEngine()
  if (!secondary || !secondary.enabled) {
    return null
  }
  const platform = track.platform || 'tx'
  try {
    await ensureSecondaryScript(secondary)
    const engine = await getEngine(secondary)
    if (!engine.platforms.includes(platform)) {
      return { ok: false, msg: `${secondary.label} 不支持平台 ${platform}` }
    }
    // 星海首次取流要先换 token，冷启动实测可能超过 6s；超时后立刻再试一次，第二次请求命中缓存通常不到 2s，比单纯把单次预算拉到 10s 更稳。
    let lastError = ''
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await withTimeout(
          engine.call(platform, 'musicUrl', {
            type: toEngineQuality(requestedQuality),
            musicInfo: track.musicInfo || {},
          }),
          6000,
          `${secondary.label} 取流超时`,
        )
        if (res?.ok) {
          const url = engineResultUrl(res.data)
          if (!/^https?:\/\//i.test(url)) {
            return { ok: false, msg: `${secondary.label} 未返回有效播放链接` }
          }
          if (process.env.XINGXING_LX_DEBUG === '1') {
            try {
              console.info('[lx] secondary url host', new URL(url).hostname)
            } catch {
              /* 非法 URL 已在上面拒绝 */
            }
          }
          const actual = await verifyPlayUrlQuality(url, requestedQuality, track, secondary.label)
          if (!actual.ok) return actual
          return {
            ok: true,
            // 探测时已经跟随 302；优先用最终 CDN 地址，避免把星海代理域名交给媒体栈。
            url: actual.actual?.finalUrl || url,
            engine: 'xinghai',
            quality: requestedQuality,
            verified: true,
          }
        }
        lastError = res?.msg || `${secondary.label} 未返回播放链接`
        if (attempt === 0 && /超时/.test(lastError)) continue
        return { ok: false, msg: lastError }
      } catch (err) {
        lastError = `${secondary.label} 取流失败：${errorMessage(err)}`
        if (attempt === 0 && /超时/.test(lastError)) continue
        return { ok: false, msg: lastError }
      }
    }
    return { ok: false, msg: lastError || `${secondary.label} 取流失败` }
  } catch (err) {
    return { ok: false, msg: `${secondary.label} 取流失败：${errorMessage(err)}` }
  }
}

/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
async function getCustomPlayUrl(track, requestedQuality) {
  const engines = customEngines.getEnabledCustomEngines()
  if (!engines.length) return null
  const platform = track.platform || 'tx'
  const errors = []
  let attempted = false
  for (const config of engines) {
    try {
      // 启用时已经缓存过平台列表；能确定不支持就先跳过，避免为每首歌都冷启动无关脚本。
      if (config.platforms?.length && !config.platforms.includes(platform)) continue
      const engine = await getEngine(config)
      if (!engine.platforms.includes(platform)) continue
      attempted = true
      const res = await withTimeout(
        engine.call(platform, 'musicUrl', {
          type: toEngineQuality(requestedQuality),
          musicInfo: track.musicInfo || {},
        }),
        6000,
        `${config.label} 取流超时`,
      )
      if (!res?.ok) {
        errors.push(`${config.label}：${res?.msg || '未返回播放链接'}`)
        continue
      }
      const url = engineResultUrl(res.data)
      if (!/^https?:\/\//i.test(url)) {
        errors.push(`${config.label}：未返回有效播放链接`)
        continue
      }
      // 自定义源同样属于落雪聚合：必须确认是完整音频，且实际码率满足当前档位。
      const actual = await verifyPlayUrlQuality(url, requestedQuality, track, config.label)
      if (!actual.ok) {
        errors.push(actual.msg || `${config.label} 链接不可用`)
        continue
      }
      return {
        ok: true,
        url: actual.actual?.finalUrl || url,
        engine: 'custom:' + config.id,
        quality: requestedQuality,
        verified: true,
      }
    } catch (err) {
      attempted = true
      errors.push(`${config.label}：${errorMessage(err)}`)
    }
  }
  if (!attempted) return null
  return { ok: false, msg: errors.join('；') || '自定义音源未返回可用链接' }
}

/**
 * @param {PlayUrlResult|null} result
 * @param {LxTrack} track
 * @returns {Promise<PlayUrlResult|null>}
 */
async function ensureFullTrack(result, track) {
  if (!result?.ok) return result
  if (result.preview) {
    return {
      ok: false,
      preview: true,
      msg: result.msg || '落雪聚合只接受完整音频，已跳过试听片段',
    }
  }
  if (result.verified) return result
  if (!result.url) {
    return { ok: false, msg: '取流结果缺少播放地址' }
  }
  const checked = await inspectPlayUrlQuality(result.url, track, {
    timeout: 2000,
    maxBytes: 32768,
  })
  if (!checked.ok) {
    return {
      ok: false,
      preview: Boolean(checked.preview),
      msg: checked.msg || '落雪聚合未能确认该地址是完整音频',
    }
  }
  return {
    ...result,
    url: checked.finalUrl || result.url,
    verified: true,
  }
}

/**
 * @param {LxTrack} track
 * @param {string} [quality]
 * @returns {Promise<PlayUrlResult>}
 */
async function getPlayUrl(track, quality) {
  const platform = track.platform || 'tx'
  const requestedQuality = normalizeLxQuality(quality ?? track.quality)
  const started = Date.now()
  let primaryError = ''

  try {
    const primary = await getPrimaryPlayUrl(track, requestedQuality)
    const accepted = await ensureFullTrack(primary, track)
    if (accepted?.ok) {
      logPlayUrl({ platform, quality: requestedQuality, engine: accepted.engine, started, ok: true })
      return accepted
    }
    primaryError = accepted?.msg || '主音源取流失败'
  } catch (err) {
    primaryError = errorMessage(err)
  }

  // 自定义音源默认不启用；启用后排在 CCNET 之后、星海之前，作为额外的完整音频补充源。
  const custom = await getCustomPlayUrl(track, requestedQuality)
  const acceptedCustom = await ensureFullTrack(custom, track)
  if (acceptedCustom?.ok) {
    logPlayUrl({
      platform,
      quality: requestedQuality,
      engine: acceptedCustom.engine,
      started,
      ok: true,
    })
    return acceptedCustom
  }

  const secondary = await getSecondaryPlayUrl(track, requestedQuality)
  const acceptedSecondary = await ensureFullTrack(secondary, track)
  if (acceptedSecondary?.ok) {
    logPlayUrl({
      platform,
      quality: requestedQuality,
      engine: acceptedSecondary.engine,
      started,
      ok: true,
    })
    return acceptedSecondary
  }
  logPlayUrl({ platform, quality: requestedQuality, engine: 'none', started, ok: false })
  const customError = acceptedCustom?.msg ? '自定义源：' + acceptedCustom.msg : ''
  if (acceptedSecondary?.msg) {
    return {
      ok: false,
      msg: [primaryError, customError, '备用源：' + acceptedSecondary.msg].filter(Boolean).join('；'),
    }
  }
  return { ok: false, msg: [primaryError, customError].filter(Boolean).join('；') || '取流失败' }
}
module.exports = { getPlayUrl, getCustomPlayUrl }