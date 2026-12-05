/* 落雪官方兜底取流：酷我直链、酷狗 tracker、QQ 同名跨源兜底。 */
const { errorMessage } = require('../lib/errors.cjs')
const qqmusic = require('../qqmusic.cjs')
const { withTimeout } = require('../lib/with-timeout.cjs')
const {
  normalizeKuwoRid,
  toKuwoBr,
  buildKuwoApiUrl,
  describeKuwoQuality,
  kuwoQualityMeets,
  kuwoActualQuality,
  kuwoQualityLabel,
} = require('./kuwo.cjs')
const {
  kugouHashes,
  buildKugouTrackerUrl,
  qualityFromKugouTracker,
  normalizeKugouPlayUrl,
  pickQqMatch,
} = require('./kugou.cjs')
const { cleanQuery } = require('./query.cjs')
const { requestAsync, UA } = require('./http-client.cjs')
const {
  KUWO_UA,
  inspectPlayUrlQuality,
  verifyPlayUrlQuality,
} = require('./playback-probe.cjs')

/** @typedef {import('./playback-probe.cjs').LxTrack} LxTrack */
/** @typedef {import('./playback-probe.cjs').PlayUrlResult} PlayUrlResult */
/** @typedef {{ code?: number, msg?: string, data?: { url?: string, surl?: string, bitrate?: number|string, format?: string, [key: string]: unknown } }} KuwoApiResponse */
/** @typedef {{ status?: number, error?: string, msg?: string, url?: string|string[], bitRate?: number|string, extName?: string, [key: string]: unknown }} KugouTrackerResponse */
/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
async function getKuwoOfficialUrl(track, requestedQuality) {
  const rid = normalizeKuwoRid(track)
  if (!rid) return { ok: false, msg: '酷我曲目缺少可用的 rid' }
  const br = toKuwoBr(requestedQuality)
  try {
    const { body: rawBody } = await requestAsync(buildKuwoApiUrl(rid, br), {
      headers: { 'User-Agent': KUWO_UA },
      timeout: 10000,
    })
    const body = /** @type {KuwoApiResponse} */ (rawBody)
    if (!body || body.code !== 200 || !body.data) {
      return { ok: false, msg: '酷我官方暂无可用直链' }
    }
    const url = body.data.surl || body.data.url || ''
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, msg: '酷我官方未返回有效播放链接' }
    }
    if (!kuwoQualityMeets(requestedQuality, body.data)) {
      // 请求 320k 但官方只给 128k 时不再直接判失败：渲染层还会用 standard 重试一轮，
      // 用户等于白等一次完整取流。这里按实际档位降级接收，quality 如实标注。
      const actualQuality = kuwoActualQuality(body.data)
      if (!actualQuality) {
        return {
          ok: false,
          msg:
            '酷我官方仅返回 ' +
            describeKuwoQuality(body.data) +
            '，码率异常，未接收；可换一首',
        }
      }
      const checked = await verifyPlayUrlQuality(url, actualQuality, track, '酷我官方')
      if (!checked.ok) return checked
      return {
        ok: true,
        url: checked.actual?.finalUrl || url,
        engine: 'kuwo-official',
        quality: actualQuality,
        verified: true,
        msg: '酷我官方仅提供「' + kuwoQualityLabel(actualQuality) + '」档，已按实际档位播放',
      }
    }
    // 接口返回的 bitrate/format 仍可能和实际流不一致，落地前再核对一次头部。
    const actual = await verifyPlayUrlQuality(url, requestedQuality, track, '酷我官方')
    if (!actual.ok) return actual
    return {
      ok: true,
      url: actual.actual?.finalUrl || url,
      engine: 'kuwo-official',
      quality: requestedQuality,
      verified: true,
    }
  } catch (err) {
    return { ok: false, msg: '酷我官方取流失败：' + errorMessage(err) }
  }
}

/*
 * 酷狗官方 tracker：无需登录即可拿到直链，CCNET 超时/返回死链时兜底。tracker 只按 hash 返回一条 URL；有 320/FLAC hash 的曲目优先尝试高hash，
 * 但账号无权限时仍会回 128k，所以返回的 quality 必须按 bitRate/extName 标真实值。
 */
/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
async function getKugouOfficialUrl(track, requestedQuality) {
  const hashes = kugouHashes(track, requestedQuality)
  if (!hashes.length) return { ok: false, msg: '酷狗曲目缺少可用的 hash' }
  let lastMsg = ''
  for (const hash of hashes) {
    try {
      const { body: rawBody } = await requestAsync(buildKugouTrackerUrl(hash), {
        headers: { 'User-Agent': UA, Referer: 'https://www.kugou.com/' },
        timeout: 8000,
      })
      const body = /** @type {KugouTrackerResponse} */ (rawBody)
      const raw = Array.isArray(body?.url) ? body.url[0] : body?.url
      if (Number(body?.status) !== 1 || !raw) {
        lastMsg = body?.error || body?.msg || '酷狗官方暂未返回可播放直链'
        continue
      }
      const url = normalizeKugouPlayUrl(raw)
      if (!url) {
        lastMsg = '酷狗官方返回了非酷狗域名的播放地址'
        continue
      }
      // tracker 的 extName/bitRate 只是返回声明，真正的流仍可能是试听片段；
      // 落雪聚合要求完整曲目，这里先读头部确认时长再接收。
      const checked = await inspectPlayUrlQuality(url, track, { timeout: 2000, maxBytes: 32768 })
      if (!checked.ok) {
        lastMsg = checked.msg || '酷狗官方链接不可用'
        continue
      }
      return {
        ok: true,
        url: checked.finalUrl || url,
        engine: 'kugou-official',
        quality: qualityFromKugouTracker(body),
        verified: true,
      }
    } catch (err) {
      lastMsg = '酷狗官方取流失败：' + errorMessage(err)
    }
  }
  return { ok: false, msg: lastMsg || '酷狗官方暂无可用直链' }
}

/*
 * 酷狗付费/无版权曲目连官方 tracker 也拿不到直链。这里用歌名+歌手精确匹配
 * QQ 官方曲库兜底；匹配必须歌名和歌手同时命中，避免播成同名的另一首歌。
 */
/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
async function getQqFallbackUrl(track, requestedQuality) {
  const title = track?.title || track?.musicInfo?.name || ''
  const artist = track?.artist || track?.musicInfo?.singer || ''
  if (!title) return { ok: false, msg: '曲目缺少歌名，无法跨源兜底' }
  const queries = []
  const full = cleanQuery(title, artist)
  if (full) queries.push(full)
  const titleOnly = String(title)
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (titleOnly && !queries.includes(titleOnly)) queries.push(titleOnly)
  let lastMsg = ''
  for (const query of queries) {
    let list = []
    try {
      list = await withTimeout(qqmusic.search(query, 1, 8), 6000, 'QQ 备用搜索超时')
    } catch (err) {
      lastMsg = errorMessage(err)
      continue
    }
    const hit = pickQqMatch(list, track)
    if (!hit?.mid) {
      lastMsg = 'QQ 未找到歌名+歌手完全匹配的曲目'
      continue
    }
    try {
      const res = await withTimeout(qqmusic.getPlayUrl(String(hit.mid), requestedQuality), 6000, 'QQ 备用取流超时')
      if (res?.ok && res.url) {
        if (res.preview) {
          lastMsg = 'QQ 备用只返回了试听片段'
          continue
        }
        const checked = await inspectPlayUrlQuality(res.url, track, {
          timeout: 2000,
          maxBytes: 32768,
        })
        if (!checked.ok) {
          lastMsg = checked.msg || 'QQ 备用链接不可用'
          continue
        }
        return {
          ok: true,
          url: checked.finalUrl || res.url,
          engine: 'qq-cross-source',
          quality: res.quality || requestedQuality,
          verified: true,
        }
      }
      lastMsg = res?.msg || 'QQ 备用未返回播放地址'
    } catch (err) {
      lastMsg = 'QQ 备用取流失败：' + errorMessage(err)
    }
  }
  return { ok: false, msg: lastMsg || 'QQ 备用未找到可播放版本' }
}

/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 * @param {unknown} reason
 */
async function getKugouFallbackUrl(track, requestedQuality, reason = '') {
  const official = await getKugouOfficialUrl(track, requestedQuality)
  if (official.ok) return official
  const qq = await getQqFallbackUrl(track, requestedQuality)
  if (qq?.ok) return qq
  const parts = [reason, official.msg, qq?.msg].filter(Boolean)
  return { ok: false, msg: parts.join('；') || '酷狗取流失败' }
}
module.exports = { getKuwoOfficialUrl, getKugouOfficialUrl, getQqFallbackUrl, getKugouFallbackUrl }