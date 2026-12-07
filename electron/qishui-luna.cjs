// 汽水音乐 Luna 播放协议（Electron 主进程）
// 与 qishui-client 的车机开放协议并行：车机 /media/mget 已不下发 player_info，
// 这里改用 PC/Web 端的两条公开合同：
//   1) 匿名：GET beta-luna.douyin.com/luna/h5/seo_track —— 免费曲目给完整时长
//   2) 账号：GET api.qishui.com/luna/track —— 带 sessionid cookie，按账号权益给完整时长
// 两者都返回 track_player.video_model.video_list[]，每项含 main_url / video_meta / encrypt_info。
// 不引入原生签名库：账号请求只需要 cookie，不需要 x-helios 之类签名头。
const APP_ID = '386088'
const PUBLIC_API = 'https://beta-luna.douyin.com'
const ACCOUNT_API = 'https://api.qishui.com'
// 网页版 UA 用于匿名 seo_track；账号接口按官方 PC 客户端 UA，二者不能互换，
// 否则上游会按端能力裁剪返回（实测网页 UA 请求账号接口拿不到加密授权信息）。
const UA_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'
const UA_PC = 'LunaPC/3.0.0(290101097)'
const REQUEST_TIMEOUT_MS = 12000

/** @typedef {{ codec_type?: string, quality?: string, bitrate?: number, size?: number, vtype?: string }} LunaVideoMeta */
/** @typedef {{ encrypt?: boolean, encryption_method?: string, spade_a?: string }} LunaEncryptInfo */
/** @typedef {{
 *   main_url?: string,
 *   backup_url?: string[],
 *   video_meta?: LunaVideoMeta,
 *   encrypt_info?: LunaEncryptInfo,
 * }} LunaVariant */
/** @typedef {{
 *   video_duration?: number,
 *   is_preview?: boolean,
 *   video_list?: LunaVariant[] | Record<string, LunaVariant>,
 * }} LunaVideoModel */
/** @typedef {{
 *   status_code?: number,
 *   status_info?: { status_code?: number, code?: number },
 *   error_code?: number,
 *   data?: { error_code?: number },
 *   seo_track?: {
 *     track?: { preview?: { start?: number, duration?: number }, audition_info?: { start_time_ms?: number } },
 *   },
 *   track_player?: { video_model?: LunaVideoModel },
 * }} LunaPayload */
/** @typedef {{
 *   url: string,
 *   quality: string,
 *   preview: boolean,
 *   durationMs: number,
 *   clipStartMs?: number,
 *   encrypted: boolean,
 *   keyHex: string,
 * }} LunaPlayable */

/**
 * 汽水返回的歌曲 ID 是 19 位整数，超过 Number.MAX_SAFE_INTEGER，
 * 直接 JSON.parse 会把末尾数字改掉，导致请求到别的歌。这里把长整数
 * 原样包成字符串再解析。
 * @param {string} text
 * @returns {LunaPayload}
 */
function parseJsonKeepingIds(text) {
  const guarded = text.replace(/"(?:\\.|[^"\\])*"|-?\d{16,}/g, (token) =>
    token.startsWith('"') ? token : `"${token}"`,
  )
  return JSON.parse(guarded)
}

/**
 * @param {string} url
 * @param {{ cookie?: string, ua?: string, signal?: AbortSignal | null }} [options]
 * @returns {Promise<LunaPayload>}
 */
async function getJson(url, options = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  /** @type {AbortSignal[]} */
  const signals = [controller.signal]
  if (options.signal) signals.push(options.signal)
  const signal =
    signals.length > 1 && typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : controller.signal
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal,
      headers: {
        'User-Agent': options.ua || UA_WEB,
        Accept: 'application/json',
        ...(options.cookie ? { Cookie: options.cookie } : {}),
      },
    })
    const text = await response.text()
    if (!response.ok) {
      const err = /** @type {Error & { code?: string, stage?: string }} */ (
        new Error(`上游返回 HTTP ${response.status}`)
      )
      err.code =
        response.status === 401 ? 'auth-required' : response.status === 429 ? 'rateLimit' : 'upstream'
      err.stage = 'luna'
      throw err
    }
    return parseJsonKeepingIds(text)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 判断响应里的业务错误码。汽水把错误放在多个位置，全部扫一遍。
 * @param {LunaPayload | null | undefined} payload
 */
function businessCode(payload) {
  const codes = [
    payload?.status_code,
    payload?.status_info?.status_code,
    payload?.status_info?.code,
    payload?.error_code,
    payload?.data?.error_code,
  ].map(Number)
  return codes.find((code) => Number.isFinite(code) && code !== 0) || 0
}

/**
 * @param {LunaPayload | null | undefined} payload
 */
function assertUsable(payload) {
  const code = businessCode(payload)
  if (!code) return
  const err = /** @type {Error & { code?: string, upstreamCode?: string, stage?: string }} */ (
    new Error(`汽水返回错误码 ${code}`)
  )
  // 1000016 = 未登录 / 会话失效；2046 = 需要安全验证；7 = 限流。
  err.code =
    code === 1000016 ? 'auth-required' : code === 7 ? 'rateLimit' : code === 2046 ? 'verify' : 'rejected'
  err.upstreamCode = String(code)
  err.stage = 'luna'
  throw err
}

/**
 * 上游把 video_model 从对象改成了 JSON 字符串（2026-12 实测），里面才是
 * video_list / video_duration / is_preview。这里统一解一层，并保留对象形式兼容。
 * 长整数 ID 必须原样保成字符串，继续复用 parseJsonKeepingIds。
 * @param {unknown} value
 * @returns {LunaVideoModel | undefined}
 */
function asVideoModel(value) {
  if (!value) return undefined
  if (typeof value === 'string') {
    try {
      return /** @type {LunaVideoModel} */ (parseJsonKeepingIds(value))
    } catch {
      return undefined
    }
  }
  if (Array.isArray(value)) {
    // 极端情况：被按字符拆成数组，拼回去再解
    try {
      return /** @type {LunaVideoModel} */ (parseJsonKeepingIds(value.join('')))
    } catch {
      return undefined
    }
  }
  return /** @type {LunaVideoModel} */ (value)
}

/**
 * video_list 在不同端上是数组或对象，统一成数组。
 * @param {LunaVideoModel | undefined} model
 * @returns {LunaVariant[]}
 */
function variantList(model) {
  if (!model || !model.video_list) return []
  const raw = model.video_list
  return Array.isArray(raw) ? raw : Object.values(raw)
}

const QUALITY_RANK = { medium: 0, higher: 1, highest: 2 }
/** @type {Record<string, string>} */
const QUALITY_ALIAS = {
  standard: 'medium',
  high: 'highest',
  lossless: 'highest',
  hires: 'highest',
}

/**
 * spade_a 是本次授权附带的内容密钥封装。平台格式只在这里解释，
 * 解出来的是 32 位 hex 的 AES 密钥。
 * 算法来自 MIT 许可的 xTreeRoot/mygo-music-soda（playback.js contentKey）。
 * @param {unknown} value
 * @returns {string}
 */
function decodeSpadeKey(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error('汽水返回的音频授权无效')
  }
  const bytes = Array.from(Buffer.from(value, 'base64'))
  if (bytes.length < 4) throw new Error('汽水返回的音频授权无效')
  const padding = (bytes[0] ^ bytes[1] ^ bytes[2]) - 48
  if (padding < 0 || padding + 2 >= bytes.length) throw new Error('汽水返回的音频授权无效')
  const payload = bytes.slice(1, bytes.length - padding)
  const plain = payload
    .map((byte, index) => {
      let bits = index
      let count = 0
      while (bits) {
        count++
        bits &= bits - 1
      }
      let decoded = (byte ^ (index < 2 ? [250, 85][index] : payload[index - 2])) - count - 21
      while (decoded < 0) decoded += 255
      return String.fromCharCode(decoded)
    })
    .join('')
  const skip = parseInt(plain[0], 36)
  const key = plain.slice(1, plain.length - skip)
  if (!/^[0-9a-z]$/.test(plain[0]) || !/^[a-f\d]{32}$/i.test(key)) {
    throw new Error('汽水返回的音频授权无效')
  }
  return key.toLowerCase()
}

/**
 * 从 track_player 里挑一条可播的 AAC。只接受 aac/mp3，flac 需要额外容器处理且
 * 上游基本不下发，先跳过。
 * @param {LunaPayload} payload
 * @param {string} quality
 * @returns {LunaPlayable}
 */
function pickPlayable(payload, quality) {
  // 上游现把 video_model 下发为 JSON 字符串；兼容旧的对象形式。
  const model = asVideoModel(payload?.track_player?.video_model)
  const durationS = Number(model?.video_duration) || 0
  // 试听片段起点只写在 seo_track.track.preview.start（audition_info.start_time_ms 同值），
  // video_model 里没有；漏读会让媒体时间从 0 算起，歌词与实际播放的副歌整段错位。
  const previewStartMs =
    Number(
      payload?.seo_track?.track?.preview?.start ?? payload?.seo_track?.track?.audition_info?.start_time_ms,
    ) || 0
  const variants = variantList(model).filter((item) => {
    const meta = item?.video_meta || {}
    const codec = String(meta.codec_type || '').toLowerCase()
    return (
      typeof item?.main_url === 'string' &&
      /^https:\/\//i.test(item.main_url) &&
      ['aac', 'mp3'].includes(codec)
    )
  })
  if (!variants.length) {
    const err = /** @type {Error & { code?: string }} */ (new Error('汽水没有返回可播放的音频'))
    err.code = 'not-playable'
    throw err
  }
  const target = QUALITY_ALIAS[quality] || 'highest'
  const sorted = [...variants].sort(
    (a, b) =>
      (QUALITY_RANK[/** @type {keyof QUALITY_RANK} */ (String(a.video_meta?.quality || 'medium'))] ?? 0) -
      (QUALITY_RANK[/** @type {keyof QUALITY_RANK} */ (String(b.video_meta?.quality || 'medium'))] ?? 0),
  )
  const selected = target === 'medium' ? sorted[0] : sorted[sorted.length - 1]
  const encrypt = selected.encrypt_info
  const encrypted = Boolean(encrypt?.encrypt)
  if (encrypted && encrypt?.encryption_method && encrypt.encryption_method !== 'cenc-aes-ctr') {
    const err = /** @type {Error & { code?: string }} */ (new Error('汽水返回了暂不支持的加密格式'))
    err.code = 'unsupported'
    throw err
  }
  return {
    url: selected.main_url || '',
    quality: String(selected.video_meta?.quality || 'medium'),
    preview: Boolean(model?.is_preview) || previewStartMs > 0,
    durationMs: Math.round(durationS * 1000),
    ...(previewStartMs > 0 ? { clipStartMs: Math.round(previewStartMs) } : {}),
    encrypted,
    keyHex: encrypted ? decodeSpadeKey(encrypt?.spade_a) : '',
  }
}

/**
 * 匿名公开取流：免费曲目给完整时长，付费曲目只给 60 秒试听。
 * @param {string} id
 * @param {{ signal?: AbortSignal | null, quality?: string }} [options]
 * @returns {Promise<LunaPlayable>}
 */
async function seoTrack(id, options = {}) {
  const url = `${PUBLIC_API}/luna/h5/seo_track?track_id=${encodeURIComponent(id)}&device_platform=web`
  const payload = await getJson(url, { ua: UA_WEB, signal: options.signal })
  assertUsable(payload)
  return pickPlayable(payload, options.quality || 'standard')
}

/**
 * 账号取流：带汽水登录 cookie，按账号权益返回完整时长与内容密钥。
 * 缺 cookie 时抛 auth-required，由上层决定是否提示登录。
 * @param {string} id
 * @param {{ cookie: string, signal?: AbortSignal | null, quality?: string }} options
 * @returns {Promise<LunaPlayable>}
 */
async function accountTrack(id, options) {
  if (!options.cookie) {
    const err = /** @type {Error & { code?: string }} */ (new Error('需要登录汽水账号'))
    err.code = 'auth-required'
    throw err
  }
  const query = new URLSearchParams({
    aid: APP_ID,
    track_id: id,
    media_type: 'track',
    device_platform: 'web',
  })
  const payload = await getJson(`${ACCOUNT_API}/luna/track?${query}`, {
    ua: UA_PC,
    cookie: options.cookie,
    signal: options.signal,
  })
  assertUsable(payload)
  return pickPlayable(payload, options.quality || 'standard')
}

module.exports = {
  APP_ID,
  UA_WEB,
  UA_PC,
  parseJsonKeepingIds,
  decodeSpadeKey,
  pickPlayable,
  seoTrack,
  accountTrack,
}
