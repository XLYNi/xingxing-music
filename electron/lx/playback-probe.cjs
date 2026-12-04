/* 落雪播放地址探测：SSRF 白名单、音频头读取、完整时长与档位校验。 */
const { errorMessage } = require('../lib/errors.cjs')
const http = require('http')
const https = require('https')
const { isPrivateHost, isPrivateAddress, safeLookup } = require('../net/remote-guard.cjs')
const { UA } = require('./http-client.cjs')
const {
  describeKuwoQuality,
  kuwoQualityLabel,
  inspectAudioHead,
  estimateBitrate,
  kuwoProbeMeets,
} = require('./kuwo.cjs')
const { estimateAudioDurationSec, isPreviewDuration, describePreview } = require('./audio-integrity.cjs')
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
module.exports = {
  KUWO_UA,
  engineResultUrl,
  isAllowedPlaybackHost,
  isDeadKwStreamUrl,
  isEncryptedKwUrl,
  probeAudioHead,
  inspectPlayUrlQuality,
  verifyPlayUrlQuality,
  verifyKuwoPrimaryUrl,
  qualityFromProbe,
  logPlayUrl,
}