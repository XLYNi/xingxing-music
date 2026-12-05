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
const { search } = require('./search.cjs')
const { pickKugouMatch } = require('./kugou.cjs')
const { cleanQuery } = require('./query.cjs')

/** @typedef {import('./playback-probe.cjs').LxTrack} LxTrack */
/** @typedef {import('./playback-probe.cjs').PlayUrlResult} PlayUrlResult */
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
 * QQ 平台同曲兜底。
 *
 * 落雪·QQ 的曲目在未登录/无会员时官方直链必失败，CCNET 又要 10 秒以上且常给死链。
 * 这里用歌名+歌手去酷狗找同一首：酷狗无需登录，实测搜索 100–200ms、取流 250–600ms。
 * 只在 tx 平台触发；匹配要求歌名归一化相等、歌手互相包含、双方时长差 ≤5 秒，
 * 避免播成伴奏、live 或翻唱。取到的地址仍按落雪规则校验完整音频。
 * @param {LxTrack} track
 * @param {string} requestedQuality
 * @returns {Promise<PlayUrlResult|null>}
 */
async function getKugouCrossUrl(track, requestedQuality) {
  if ((track.platform || 'tx') !== 'tx') return null
  const title = track?.title || track?.musicInfo?.name || ''
  const artist = track?.artist || track?.musicInfo?.singer || ''
  if (!title) return null
  const query = cleanQuery(title, artist) || String(title)
  let list = []
  try {
    list = await withTimeout(search(query, 'kg', 8), 5000, '酷狗同曲搜索超时')
  } catch (err) {
    return { ok: false, msg: '酷狗同曲搜索失败：' + errorMessage(err) }
  }
  const hit = pickKugouMatch(list, track)
  if (!hit) return { ok: false, msg: '酷狗未找到歌名+歌手+时长匹配的曲目' }
  // 搜索结果字段是 unknown 形态，取流侧按 LxTrack 消费，这里显式收敛一次。
  /** @type {LxTrack} */
  const crossTrack = {
    platform: 'kg',
    mid: String(hit.mid || hit.musicInfo?.hash || ''),
    title: String(hit.title || ''),
    artist: String(hit.artist || ''),
    duration: Number(hit.duration) || 0,
    musicInfo: /** @type {Record<string, unknown>} */ (hit.musicInfo || {}),
  }
  try {
    const primary = await getPrimaryPlayUrl(crossTrack, requestedQuality)
    const accepted = await ensureFullTrack(primary, crossTrack)
    if (accepted?.ok) {
      return { ...accepted, engine: 'kugou-cross/' + (accepted.engine || 'unknown') }
    }
    return { ok: false, msg: '酷狗同曲取流失败：' + (accepted?.msg || '未知原因') }
  } catch (err) {
    return { ok: false, msg: '酷狗同曲取流失败：' + errorMessage(err) }
  }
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

  // QQ 专有短板：官方要会员、CCNET 慢且常给死链。星海对 QQ 也要求认证，
  // 与其白等一次 6 秒超时，不如先用酷狗同曲兜底（几百毫秒）。
  const cross = await getKugouCrossUrl(track, requestedQuality)
  if (cross?.ok) {
    logPlayUrl({
      platform,
      quality: requestedQuality,
      engine: cross.engine,
      started,
      ok: true,
    })
    return cross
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
  const crossError = cross?.msg ? '酷狗同曲：' + cross.msg : ''
  if (acceptedSecondary?.msg) {
    return {
      ok: false,
      msg: [primaryError, customError, crossError, '备用源：' + acceptedSecondary.msg]
        .filter(Boolean)
        .join('；'),
    }
  }
  return {
    ok: false,
    msg: [primaryError, customError, crossError].filter(Boolean).join('；') || '取流失败',
  }
}
module.exports = { getPlayUrl, getCustomPlayUrl }