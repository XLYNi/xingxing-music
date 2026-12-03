/*
 * 落雪音源 · 播放地址
 *
 * 取流顺序：官方直链（网易/QQ）→ CCNET 引擎 → 酷我/酷狗官方兜底 → 星海备用源。
 * 每个链接交给播放器前都经过 SSRF 白名单与音频头部探测，避免把 HTML、加密容器
 * 或已失效的代理地址当成音频。
 */
const http = require('http')
const https = require('https')
const qqmusic = require('../qqmusic.cjs')
const neteaseSource = require('../netease-source.cjs')
const { withTimeout } = require('../lib/with-timeout.cjs')
const { normalizeLxQuality, toEngineQuality } = require('./quality.cjs')
const { getSecondaryEngine } = require('./engines.cjs')
const { ensureSecondaryScript, getEngine } = require('./engine-runtime.cjs')
const {
  normalizeKuwoRid,
  toKuwoBr,
  buildKuwoApiUrl,
  describeKuwoQuality,
  kuwoQualityMeets,
  kuwoQualityLabel,
  inspectAudioHead,
  estimateBitrate,
  kuwoProbeMeets,
} = require('./kuwo.cjs')
const {
  kugouHashes,
  buildKugouTrackerUrl,
  qualityFromKugouTracker,
  normalizeKugouPlayUrl,
  pickQqMatch,
} = require('./kugou.cjs')
const { isPrivateHost, isPrivateAddress, safeLookup } = require('../net/remote-guard.cjs')
const { cleanQuery } = require('./query.cjs')
const { requestAsync, UA } = require('./http-client.cjs')
const { estimateAudioDurationSec, isPreviewDuration, describePreview } = require('./audio-integrity.cjs')
const customEngines = require('./custom-engines.cjs')

/**
 * 落雪聚合曲目。字段来自搜索/榜单结果，平台差异都收敛在这个契约里；引擎
 * 需要的原始 musicInfo 仍按未知字段透传，不在主进程里猜测第三方脚本的形状。
 * @typedef {{
 *   platform?: string,
 *   title?: string,
 *   artist?: string,
 *   duration?: number|string,
 *   quality?: string,
 *   mid?: string|number,
 *   musicInfo?: {
 *     id?: string|number,
 *     songmid?: string|number,
 *     name?: string,
 *     singer?: string,
 *     [key: string]: unknown
 *   },
 *   [key: string]: unknown
 * }} LxTrack
 */

/** @typedef {{ timeout?: number, maxBytes?: number, redirects?: number }} ProbeOptions */
/** @typedef {{ timeout?: number, maxBytes?: number }} InspectOptions */
/**
 * 一次音频头部探测的结果。成功与失败共用同一个对象，调用方先看 ok 再读
 * 成功字段；这样 Node 的流式事件处理不需要额外的联合类型断言。
 * @typedef {{
 *   ok: boolean,
 *   status?: number,
 *   format?: string,
 *   bitrate?: number,
 *   contentType?: string,
 *   contentLength?: number,
 *   durationSec?: number,
 *   finalUrl?: string,
 *   preview?: boolean,
 *   actualDurationSec?: number,
 *   expectedDurationSec?: number,
 *   msg?: string
 * }} AudioProbeResult
 */
/** @typedef {{ ok?: boolean, format?: string, bitrate?: number, finalUrl?: string }} AudioQualityInfo */
/**
 * 取流结果。actual 只在音质校验通过后存在；url 可能来自 302 后的最终 CDN。
 * @typedef {{
 *   ok: boolean,
 *   url?: string,
 *   engine?: string,
 *   quality?: string,
 *   verified?: boolean,
 *   preview?: boolean,
 *   msg?: string,
 *   actual?: AudioQualityInfo,
 *   durationSec?: number
 * }} PlayUrlResult
 */
/** @typedef {{ platform: string, quality: string, engine?: string, started: number, ok: boolean }} PlayLog */
/** @typedef {{ code?: number, msg?: string, data?: { url?: string, surl?: string, bitrate?: number|string, format?: string, [key: string]: unknown } }} KuwoApiResponse */
/** @typedef {{ status?: number, error?: string, msg?: string, url?: string|string[], bitRate?: number|string, extName?: string, [key: string]: unknown }} KugouTrackerResponse */

// ---------- 取播放链接 ----------
/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 引擎脚本的 data 可能是直链字符串，也可能包一层 { url }；在边界统一收敛。
 * @param {unknown} data
 */
function engineResultUrl(data) {
  if (typeof data === 'string') return data
  if (!data || typeof data !== 'object') return ''
  const url = /** @type {{ url?: unknown }} */ (data).url
  return typeof url === 'string' ? url : ''
}

// QQ 平台：落雪自定义音源的第三方代理经常超时/失效，改用本项目自带的官方 vkey 链路，稳定得多。
// quality 是渲染层传来的 UI 档位（standard/high/lossless）；主进程先白名单收敛，再映射成第三方脚本认识的 128k/320k/flac，绝不直接把任意字符串塞进脚本。
const KUWO_UA =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/91.0.4472.114 Mobile Safari/537.36'

// CCNET 的 kwstream 代理由第三方维护，当前对所有档位都返回 HTTP 400。
// 仍先走引擎，保留它未来恢复的可能；只有拿到这个已知坏地址时才切官方取流。
/**
 * @param {string} url
 */
function isDeadKwStreamUrl(url) {
  try {
    const u = new URL(url)
    return u.hostname === '175.27.166.236' && u.port === '8928' && u.pathname === '/kwstream'
  } catch {
    return false
  }
}

// 酷我部分 CCNET 链接是 .mgg/.kgm 加密容器：能被 HTTP 探测识别成音频，但 Chromium <audio> 没有对应的解密器，必然报
// MEDIA_ERR_SRC_NOT_SUPPORTED。
// 这类地址必须转官方 MP3 直链，不能因为“头部看起来是音频”就交给播放器。
/**
 * @param {string} url
 */
function isEncryptedKwUrl(url) {
  try {
    return /\.(?:mgg|kgm|kwm)$/i.test(new URL(url).pathname)
  } catch {
    return false
  }
}

/**
 * @param {unknown} hostname
 */
function isAllowedPlaybackHost(hostname) {
  const h = String(hostname || '')
    .toLowerCase()
    .trim()
    .replace(/^\[|\]$/g, '')
  // 播放 CDN 可能直接给公网 IP 字面地址；只放行标准四段 IPv4，其余数字缩写/十六进制/IPv6 仍拒绝，避免绕过 SSRF 防线。
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return !isPrivateAddress(h)
  return !isPrivateHost(h)
}

/*
 * CCNET 的酷我链接只给 URL，不给真实码率。取流前先读一小段头部：- 502/死链、伪装成成功的地址直接判失败；- 128k/320k/flac 按真实头部判断，避免 UI 标 320k 实际播 48k
 * AAC。
 */
/**
 * @param {string} url
 * @param {ProbeOptions} [p1]
 */
function probeAudioHead(url, { timeout = 4000, maxBytes = 65536, redirects = 3 } = {}) {
  return new Promise((resolve) => {
    let u
    try {
      u = new URL(String(url))
    } catch {
      resolve({ ok: false, msg: '无效的播放地址' })
      return
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      resolve({ ok: false, msg: '不支持的播放协议' })
      return
    }
    if (!isAllowedPlaybackHost(u.hostname)) {
      resolve({ ok: false, msg: '拒绝请求内网地址' })
      return
    }
    let settled = false
    // 进入递归重定向后，外层请求的 error/timeout 不能再抢答；否则一次有效重定向
    // 可能被已经 resume 掉的旧连接误判为失败。
    let handedOff = false
    const finish = /** @type {(result: AudioProbeResult) => void} */ ((result) => {
      if (settled) return
      settled = true
      resolve(result)
    })
    const mod = u.protocol === 'https:' ? https : http
    const req = mod.request(
      u,
      {
        method: 'GET',
        headers: {
          'user-agent': UA,
          accept: '*/*',
          'accept-encoding': 'identity',
          range: 'bytes=0-' + (maxBytes - 1),
        },
        lookup: safeLookup,
        ...(mod === https ? { rejectUnauthorized: true } : {}),
      },
      (res) => {
        const status = Number(res.statusCode) || 0
        if (status >= 300 && status < 400) {
          const location = res.headers.location
          res.resume()
          if (!location || redirects <= 0) {
            finish({ ok: false, status, msg: '播放地址重定向失败' })
            return
          }
          let next
          try {
            next = new URL(location, u).href
          } catch {
            finish({ ok: false, status, msg: '播放地址重定向无效' })
            return
          }
          handedOff = true
          probeAudioHead(next, { timeout, maxBytes, redirects: redirects - 1 }).then(finish, (err) =>
            finish({ ok: false, msg: errorMessage(err) || '重定向探测失败' }),
          )
          return
        }
        if (status !== 200 && status !== 206) {
          res.resume()
          finish({ ok: false, status, msg: 'HTTP ' + (status || 'unknown') })
          return
        }
        const headers = res.headers
        const rangeMatch = String(headers['content-range'] || '').match(/\/\s*(\d+)\s*$/)
        // 206 必须读 Content-Range 的总长度；有些 CDN 不返回 Content-Range，
        // 此时 Content-Length 只是本次 32KB 分片的长度，不能拿来推算整首时长，
        // 否则会把完整曲目误判成 32KB 的试听片段。拿不到总长就按未知处理。
        const contentLength = rangeMatch
          ? Number(rangeMatch[1])
          : status === 200
            ? Number(headers['content-length']) || 0
            : 0
        /** @type {Buffer[]} */
        const chunks = []
        let total = 0
        res.on('data', (chunk) => {
          if (settled) return
          const remaining = maxBytes - total
          if (remaining <= 0) return
          const part = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk
          chunks.push(part)
          total += part.length
          if (total >= maxBytes) {
            res.destroy()
            /** @type {Buffer} */
            const head = Buffer.concat(chunks)
            const info = inspectAudioHead(head)
            finish({
              ok: true,
              status,
              format: info.format,
              bitrate: info.bitrate,
              contentType: headers['content-type'] || '',
              contentLength,
              durationSec: estimateAudioDurationSec({
                head,
                format: info.format,
                bitrate: info.bitrate,
                contentLength,
              }),
              // 星海的 zddyr 代理会被 Chromium 的媒体 URL 安全检查直接拒绝
              // 把 302 后的真实 CDN 地址交给 <audio>，既避开代理域名也少一次跳转。
              finalUrl: u.href,
            })
          }
        })
        res.on('end', () => {
          /** @type {Buffer} */
          const head = Buffer.concat(chunks)
          const info = inspectAudioHead(head)
          finish({
            ok: true,
            status,
            format: info.format,
            bitrate: info.bitrate,
            contentType: headers['content-type'] || '',
            contentLength,
            durationSec: estimateAudioDurationSec({
              head,
              format: info.format,
              bitrate: info.bitrate,
              contentLength,
            }),
            finalUrl: u.href,
          })
        })
        res.on('error', (err) => {
          if (handedOff) return
          finish({ ok: false, status, msg: errorMessage(err) || '读取失败' })
        })
      },
    )
    req.setTimeout(timeout, () => {
      if (handedOff) return
      req.destroy(new Error('探测超时'))
    })
    req.on('error', (err) => {
      if (handedOff) return
      finish({ ok: false, msg: errorMessage(err) || '探测失败' })
    })
    req.end()
  })
}

/**
 * @param {string} url
 * @param {LxTrack} track
 * @param {InspectOptions} [p2]
 */
/**
 * @param {string} url
 * @param {LxTrack} track
 * @param {InspectOptions} [p2]
 */
async function inspectPlayUrlQuality(url, track, { timeout = 2500, maxBytes = 32768 } = {}) {
  const probe = await probeAudioHead(url, { timeout, maxBytes })
  if (!probe.ok) {
    return { ok: false, msg: probe.msg || '探测失败' }
  }
  const contentType = String(probe.contentType || '').toLowerCase()
  // 有的音源脚本会把歌曲网页/JSON 当成直链返回（酷狗 www.kugou.com/song/#hash 就是典型）。
  // 只认音频内容或能识别出 MP3/FLAC/MP4 头部的响应，避免把 HTML 交给 <audio>。
  const looksNonAudio =
    contentType.includes('text/html') ||
    contentType.includes('application/json') ||
    contentType.includes('text/plain')
  if (looksNonAudio || (!probe.format && !contentType.startsWith('audio/'))) {
    return {
      ok: false,
      msg: `返回的 Content-Type 是 ${contentType || '未知'}，不是音频流`,
    }
  }
  // 落雪聚合不接收试听片段：只要能从音频头/容器/Content-Length 推出真实时长，
  // 且明显短于曲目时长，就在交给播放器前判失败，让调用方继续找完整源。
  const expectedDurationSec = Number(track?.duration) || 0
  if (isPreviewDuration(probe.durationSec, expectedDurationSec)) {
    return {
      ok: false,
      preview: true,
      actualDurationSec: probe.durationSec,
      expectedDurationSec,
      msg: describePreview({
        actualDurationSec: probe.durationSec,
        expectedDurationSec,
      }),
    }
  }
  let bitrate = Number(probe.bitrate) || 0
  if (!bitrate && probe.format !== 'flac') {
    bitrate = estimateBitrate(probe.contentLength, track?.duration)
  }
  return {
    ok: true,
    format: probe.format,
    bitrate,
    contentType: probe.contentType || '',
    finalUrl: probe.finalUrl || url,
    durationSec: probe.durationSec,
  }
}

/**
 * @param {string} url
 * @param {string} requestedQuality
 * @param {LxTrack} track
 * @param {string} label
 * @returns {Promise<PlayUrlResult>}
 */
async function verifyPlayUrlQuality(url, requestedQuality, track, label) {
  const actual = await inspectPlayUrlQuality(url, track)
  if (!actual.ok) {
    return {
      ok: false,
      preview: Boolean(actual.preview),
      msg: `${label} 链接不可用：${actual.msg}`,
    }
  }
  const info = {
    ok: true,
    format: actual.format,
    bitrate: actual.bitrate,
    finalUrl: actual.finalUrl,
  }
  if (!kuwoProbeMeets(requestedQuality, info)) {
    return {
      ok: false,
      msg: `${label} 实际 ${describeKuwoQuality(info)}，未达到${kuwoQualityLabel(requestedQuality)}档`,
    }
  }
  return { ok: true, actual: info, durationSec: actual.durationSec }
}

/**
 * @param {string} url
 * @param {string} requestedQuality
 * @param {LxTrack} track
 * @returns {Promise<PlayUrlResult>}
 */
async function verifyKuwoPrimaryUrl(url, requestedQuality, track) {
  return verifyPlayUrlQuality(url, requestedQuality, track, 'CCNET 酷我')
}

/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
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
      return {
        ok: false,
        msg:
          '酷我官方仅返回 ' +
          describeKuwoQuality(body.data) +
          '，未达到' +
          kuwoQualityLabel(requestedQuality) +
          '档；可切到标准或换一首',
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

/**
 * @param {AudioQualityInfo} [info]
 */
function qualityFromProbe(info) {
  const format = String(info?.format || '').toLowerCase()
  const bitrate = Number(info?.bitrate) || 0
  if (format === 'flac' || bitrate >= 1000) return 'lossless'
  if (format === 'mp3' && bitrate >= 320) return 'high'
  return 'standard'
}

/**
 * @param {PlayLog} p0
 */
/**
 * @param {PlayLog} p0
 */
/**
 * @param {PlayLog} p0
 */
/**
 * @param {PlayLog} p0
 */
/**
 * @param {PlayLog} p0
 */
function logPlayUrl({ platform, quality, engine, started, ok }) {
  if (process.env.XINGXING_LX_DEBUG !== '1') return
  // 不打印带签名的 URL / token，只记录引擎、平台、档位和耗时。
  console.info('[lx] playurl', {
    platform,
    quality,
    engine,
    ok,
    elapsedMs: Date.now() - started,
  })
}

const NETEASE_QUALITY_FOR_LX = {
  standard: 'standard',
  high: 'exhigh',
  lossless: 'lossless',
}

/**
 * @param {LxTrack} track
 * @param {string} requestedQuality
 */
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
        const size = Number(res?.size) || 0
        const bitrate = Number(res?.bitrate) || 0
        const actualDurationSec = size > 0 && bitrate > 0 ? (size * 8) / (bitrate * 1000) : 0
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
    res = await withTimeout(
      engine.call(platform, 'musicUrl', {
        type: toEngineQuality(requestedQuality),
        musicInfo: track.musicInfo || {},
      }),
      platform === 'kg' ? 4500 : 6000,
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

module.exports = {
  getPlayUrl,
  getCustomPlayUrl,
  isAllowedPlaybackHost,
  isDeadKwStreamUrl,
  isEncryptedKwUrl,
  probeAudioHead,
  qualityFromProbe,
}
