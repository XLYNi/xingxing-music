/* QQ 音乐播放地址：官方 song_url 优先，旧 musicu.fcg 兜底，按档位逐级回退。 */
const { errorMessage } = require('./lib/errors.cjs')
const { getApi, callPackage, request } = require('./qqmusic-client.cjs')
const { getCookie, cookieUin, gtk } = require('./qqmusic-auth.cjs')

/** @typedef {import('./qqmusic-types.cjs').QqQuality} QqQuality */
/** @typedef {import('./qqmusic-types.cjs').QqPackagePlayResponse} QqPackagePlayResponse */
/** @typedef {import('./qqmusic-types.cjs').QqLegacyPlayResponse} QqLegacyPlayResponse */
/** @typedef {import('./qqmusic-types.cjs').QqPlayResult} QqPlayResult */
// QQ 音乐官方三档：标准（128）/ 高品质（320）/ 无损（FLAC）。
// filename 必须跟 songmid 一起送进 vkey 接口，客户端才会返回对应码率的 purl。
const QQ_QUALITY_FORMATS = {
  standard: { type: '128', prefix: 'M500', ext: '.mp3' },
  high: { type: '320', prefix: 'M800', ext: '.mp3' },
  lossless: { type: 'flac', prefix: 'F000', ext: '.flac' },
}
// 高档位取不到时按官方客户端的做法逐级回退，避免选“无损”直接播不出来。
const QQ_QUALITY_FALLBACK = {
  standard: ['standard'],
  high: ['high', 'standard'],
  lossless: ['lossless', 'high', 'standard'],
}

// 从直链文件名前缀识别实际拿到的档位：M500=128k、M800=320k、F000=FLAC。
// 服务端即使请求高档位也可能只给低档，不能只看请求参数就宣称“无损”。
/**
 * @param {string} url
 * @returns {QqQuality | ''}
 */
function detectQQLevel(url) {
  let path = ''
  try {
    path = new URL(url).pathname.toUpperCase()
  } catch {
    path = String(url || '').toUpperCase()
  }
  if (path.includes('/F000')) return 'lossless'
  if (path.includes('/M800')) return 'high'
  if (path.includes('/M500') || path.includes('/C400')) return 'standard'
  return ''
}

// 获取播放地址：优先走 qqmusic-api-enhanced 的 song_url（带官方 filename），失败时回退到项目原有的 musicu.fcg 请求，保证标准档在旧登录态下仍可播放。
/**
 * @param {string} mid
 * @param {string} [quality]
 * @returns {Promise<QqPlayResult>}
 */
async function getPlayUrl(mid, quality = 'standard') {
  const requestedQuality = /** @type {QqQuality | undefined} */ (
    QQ_QUALITY_FALLBACK[/** @type {QqQuality} */ (quality)] ? quality : undefined
  )
  // 未知音质不再静默降级成 standard，避免设置页/调用方把错误档位当成已生效。
  if (!requestedQuality) return { ok: false, msg: '不支持的 QQ 音质档位：' + quality }
  const guid = String(Math.floor(1000000000 + Math.random() * 9000000000))
  // 登录态用真实 uin / g_tk，未登录回退游客值（保持原有可播放性）
  const cookie = getCookie()
  const uin = cookie ? cookieUin() : '0'
  const token = cookie && uin !== '0' ? String(gtk()) : '5381'
  /** @type {QqQuality[]} */
  const chain = /** @type {QqQuality[]} */ (
    QQ_QUALITY_FALLBACK[requestedQuality] || QQ_QUALITY_FALLBACK.standard
  )
  const api = await getApi().catch(() => null)
  let lastMsg = ''

  /** @param {QqQuality} level */
  const fromPackage = async (level) => {
    if (!api?.song_url) return null
    const format = QQ_QUALITY_FORMATS[level] || QQ_QUALITY_FORMATS.standard
    try {
      const json = /** @type {QqPackagePlayResponse} */ (
        await callPackage(api, 'song_url', [{ id: mid, type: format.type, cookie }], 'qq-song-url')
      )
      const url = json?.body?.urls?.[mid] || json?.body?.data?.[0]?.url || ''
      if (url && !url.includes('RS02')) return url
      lastMsg = json?.body?.raw?.msg || json?.body?.message || lastMsg
    } catch (err) {
      lastMsg = errorMessage(err)
    }
    return null
  }

  /** @param {QqQuality} level */
  const fromLegacy = async (level) => {
    const format = QQ_QUALITY_FORMATS[level] || QQ_QUALITY_FORMATS.standard
    const data = {
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: {
          guid,
          songmid: [mid],
          songtype: [0],
          // 标准档沿用旧请求（不传 filename）；只有高品质/无损才指定 filename。
          ...(level === 'standard' ? {} : { filename: [`${format.prefix}${mid}${mid}${format.ext}`] }),
          uin,
          loginflag: 1,
          platform: '20',
        },
      },
      comm: { uin: Number(uin) || 0, format: 'json', ct: 24, cv: 0 },
    }
    const qs = new URLSearchParams({
      '-': 'getplaysongvkey',
      g_tk: token,
      loginUin: uin,
      hostUin: '0',
      format: 'json',
      inCharset: 'utf8',
      outCharset: 'utf-8',
      notice: '0',
      platform: 'yqq.json',
      needNewCode: '0',
      data: JSON.stringify(data),
    })
    /** @type {Record<string, string>} */
    const headers = {}
    if (cookie) headers.Cookie = cookie
    try {
      const json = /** @type {QqLegacyPlayResponse} */ (
        await request('https://u.y.qq.com/cgi-bin/musicu.fcg?' + qs.toString(), { headers })
      )
      const info = json?.req_0?.data?.midurlinfo?.[0]
      const purl = info?.purl || ''
      const sips = json?.req_0?.data?.sip || []
      if (!info || !purl || purl.includes('RS02')) {
        lastMsg = json?.req_0?.data?.msg || lastMsg
        return null
      }
      const sip = sips.find((s) => /stream|qqmusic|\.tc\.qq\.com/.test(s)) || sips[0] || ''
      return sip + purl
    } catch (err) {
      lastMsg = errorMessage(err)
      return null
    }
  }

  for (const level of chain) {
    const url = (await fromPackage(level)) || (await fromLegacy(level))
    if (url) return { ok: true, url, quality: detectQQLevel(url) || level }
  }

  // 只匹配明确的权限/版权失败信号；不能把响应里出现 purl 这类普通字段当成拒因。
  const denied = /fnameHitCache|110\.176|RS02|无版权|not.*available|no.*copyright/i.test(lastMsg || '')
  return {
    ok: false,
    needVip: denied,
    msg: denied
      ? '该歌曲当前账号无播放权限（可能需要 QQ 音乐会员，或受版权/地区限制）'
      : lastMsg || '无法获取播放地址（可能需要登录或该歌曲无版权）',
  }
}

module.exports = { detectQQLevel, getPlayUrl }
