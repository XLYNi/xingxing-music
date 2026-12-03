// 网易云音乐扫码登录模块（Electron 主进程）
// 自实现 weapi 加密（AES-CBC + RSA），不依赖重量级第三方包。
// 登录成功后把 MUSIC_U / __csrf 写入 netease-cookie.txt，供后续音源/歌词接口使用。
/// <reference path="./types/qrcode.d.ts" />
const https = require('https')
const crypto = require('crypto')
const QRCode = require('qrcode')
const { dataFile } = require('./data-path.cjs')
const secureStore = require('./secure-store.cjs')
const { withSourceRetry } = require('./lib/source-retry.cjs')
const { abortError } = require('./lib/search-session.cjs')

const COOKIE_PATH = dataFile('netease-cookie.txt')

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

// ---------- weapi 加密 ----------
const IV = '0102030405060708'
const PRESET_KEY = '0CoJUm6Qyw8W8jud'
const PUBLIC_KEY = '010001'
const MODULUS =
  '00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab' +
  '17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c938' +
  '70114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b' +
  '97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7'

/**
 * 网易云 weapi 的登录响应只依赖这些字段；其余字段由音源模块按自己的契约处理。
 * @typedef {{ code?: number, msg?: string, unikey?: string, nickname?: string, profile?: { nickname?: string, userId?: string|number } }} NeteaseLoginJson
 * @typedef {{ json: NeteaseLoginJson, setCookie: string[] }} NeteasePostResult
 * @typedef {{ key: string, id: string, seq: number }} NeteaseLoginSession
 */

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * @param {string} text
 * @param {string} secKey
 */
/**
 * @param {string} text
 * @param {string} secKey
 */
function aesEncrypt(text, secKey) {
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(secKey), Buffer.from(IV))
  return Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64')
}

/**
 * @param {bigint} base
 * @param {bigint} exp
 * @param {bigint} mod
 */
/**
 * @param {bigint} base
 * @param {bigint} exp
 * @param {bigint} mod
 */
/**
 * @param {bigint} base
 * @param {bigint} exp
 * @param {bigint} mod
 */
function modPow(base, exp, mod) {
  let result = 1n
  base = base % mod
  while (exp > 0n) {
    if (exp % 2n === 1n) result = (result * base) % mod
    exp = exp >> 1n
    base = (base * base) % mod
  }
  return result
}

/**
 * @param {string} text
 * @param {string} pubKey
 * @param {string} modulus
 */
/**
 * @param {string} text
 * @param {string} pubKey
 * @param {string} modulus
 */
/**
 * @param {string} text
 * @param {string} pubKey
 * @param {string} modulus
 */
function rsaEncrypt(text, pubKey, modulus) {
  const reversed = text.split('').reverse().join('')
  const textInt = BigInt('0x' + Buffer.from(reversed, 'utf8').toString('hex'))
  return modPow(textInt, BigInt('0x' + pubKey), BigInt('0x' + modulus))
    .toString(16)
    .padStart(256, '0')
}

/**
 * @param {number} length
 */
function randomString(length) {
  // weapi 的 aes 密钥不能依赖 Math.random，使用密码学随机字节再映射到字母数字表。
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const bytes = crypto.randomBytes(length)
  let s = ''
  for (let i = 0; i < length; i++) s += chars[bytes[i] % chars.length]
  return s
}

/**
 * @param {Record<string, unknown>} object
 */
function weapi(object) {
  const text = JSON.stringify(object)
  const secretKey = randomString(16)
  const params = aesEncrypt(aesEncrypt(text, PRESET_KEY), secretKey)
  const encSecKey = rsaEncrypt(secretKey, PUBLIC_KEY, MODULUS)
  return new URLSearchParams({ params, encSecKey }).toString()
}

// ---------- 网络 ----------
const MAX_BODY_BYTES = 2 * 1024 * 1024

/**
 * @param {string} pathname
 * @param {Record<string, unknown>} payload
 * @param {string} [cookie]
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<NeteasePostResult>}
 */
function post(pathname, payload, cookie = '', signal = undefined) {
  const body = weapi(payload)
  return new Promise((resolve, reject) => {
    let settled = false
    /** @type {import('http').ClientRequest|null} */
    let req = null
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    /** @param {NeteasePostResult} value */
    const succeed = (value) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    /** @param {unknown} error */
    const fail = (error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const onAbort = () => {
      try {
        req?.destroy()
      } catch {}
      fail(abortError())
    }
    if (signal?.aborted) {
      fail(abortError())
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const headers = {
      'User-Agent': UA,
      Referer: 'https://music.163.com/',
      Origin: 'https://music.163.com',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body),
      Cookie: cookie || 'os=pc; appver=2.10.13',
    }
    const request = https.request(
      { hostname: 'music.163.com', port: 443, path: pathname, method: 'POST', headers },
      (res) => {
        const status = res.statusCode || 0
        if (status < 200 || status >= 300) {
          res.resume()
          fail(new Error(`网易云响应 HTTP ${status}`))
          return
        }
        let data = ''
        let size = 0
        res.on('data', (c) => {
          if (settled) return
          const chunk = Buffer.from(c)
          size += chunk.length
          if (size > MAX_BODY_BYTES) {
            try {
              res.destroy()
            } catch {}
            fail(new Error('网易云响应体过大'))
            return
          }
          data += chunk.toString('utf8')
        })
        res.on('end', () => {
          if (settled) return
          /** @type {NeteaseLoginJson} */
          let json
          try {
            json = /** @type {NeteaseLoginJson} */ (JSON.parse(data))
          } catch {
            json = { code: -1, msg: '响应解析失败' }
          }
          succeed({ json, setCookie: res.headers['set-cookie'] || [] })
        })
      },
    )
    req = request
    request.on('error', fail)
    request.setTimeout(12000, () => {
      request.destroy()
      fail(new Error('请求超时'))
    })
    request.write(body)
    request.end()
  })
}

// ---------- Cookie 管理 ----------
function getCookie() {
  try {
    return secureStore.read(COOKIE_PATH).trim()
  } catch {
    return ''
  }
}

function hasCookie() {
  return /MUSIC_U=/.test(getCookie())
}

function clearCookie() {
  // 返回持久化结果：退出必须等磁盘清干净才能报成功。
  try {
    return secureStore.write(COOKIE_PATH, '')
  } catch (err) {
    return { ok: false, error: errorMessage(err) }
  }
}

/**
 * @param {string[]} setCookieArr
 */
function pickCookies(setCookieArr) {
  /** @type {Record<string, string>} */
  const picked = {}
  for (const line of setCookieArr) {
    const m = /^([^=]+)=([^;]*)/.exec(line)
    if (!m) continue
    const key = m[1].trim()
    if (key === 'MUSIC_U' || key === '__csrf') picked[key] = m[2]
  }
  return picked
}

/**
 * @param {string[]} setCookieArr
 */
async function saveFromSetCookie(setCookieArr) {
  const picked = pickCookies(setCookieArr)
  if (!picked.MUSIC_U) return { ok: false, error: '登录响应没有 MUSIC_U' }
  const parts = [`MUSIC_U=${picked.MUSIC_U}`]
  if (picked.__csrf) parts.push(`__csrf=${picked.__csrf}`)
  return secureStore.write(COOKIE_PATH, parts.join('; '))
}

// 普通 weapi 响应里的 __csrf 轮换也要并回 cookie 文件，否则后续整条链路 403。
/**
 * @param {string[]} setCookieArr
 */
async function mergeFromSetCookie(setCookieArr) {
  const picked = pickCookies(setCookieArr)
  if (!picked.__csrf) return false
  const current = getCookie()
  const m = /__csrf=([^;]+)/.exec(current)
  if (m && m[1] === picked.__csrf) return false
  const next = m
    ? current.replace(/__csrf=[^;]+/, `__csrf=${picked.__csrf}`)
    : `${current}${current ? '; ' : ''}__csrf=${picked.__csrf}`
  try {
    const written = await secureStore.write(COOKIE_PATH, next)
    return written?.ok !== false
  } catch {
    return false
  }
}

// ---------- 登录流程 ----------
// 当前进行中的二维码会话
/** @type {NeteaseLoginSession|null} */
let session = null
// 和 QQ 一样给每次二维码会话发唯一 id，防止旧弹窗轮询串查新会话。
let createSeq = 0

async function qrCreate() {
  // 在请求发出前就占号，避免两个并发请求按“完成顺序”而非“发起顺序”争会话。
  const seq = ++createSeq
  const { json } = await post('/weapi/login/qrcode/unikey', { type: 1, csrf_token: '' })
  if (json.code !== 200 || !json.unikey) {
    return { ok: false, msg: '获取登录 key 失败：' + (json.msg || json.code) }
  }
  const unikey = json.unikey
  const qrUrl = `https://music.163.com/login?codekey=${unikey}`
  const qrimg = await QRCode.toDataURL(qrUrl, {
    width: 220,
    margin: 1,
    color: { dark: '#2b2b38', light: '#ffffff' },
  })
  if (seq !== createSeq) return { ok: false, code: 409, msg: '已被更新的二维码取代' }
  session = { key: unikey, id: crypto.randomUUID(), seq }
  return { ok: true, qrimg, url: qrUrl, sessionId: session.id }
}

/**
 * @param {string} sessionId
 */
async function qrCheck(sessionId) {
  if (!session || !session.key) {
    return { ok: false, code: 800, msg: '二维码会话已失效，请重新获取' }
  }
  // 缺 id 或旧弹窗 id 一律按过期处理，不能拿旧轮询结果写当前会话。
  if (sessionId !== session.id) return { ok: false, code: 409, msg: '二维码会话已更新，请以当前弹窗为准' }
  const { json, setCookie } = await post('/weapi/login/qrcode/client/login', {
    key: session.key,
    type: 1,
    csrf_token: '',
  })
  const code = json.code
  if (code === 803) {
    const saved = await saveFromSetCookie(setCookie)
    if (!saved?.ok) {
      return { ok: false, code: 500, msg: '登录成功但凭据保存失败：' + (saved?.error || '未知错误') }
    }
    const m = /MUSIC_U=([^;]+)/.exec(getCookie())
    session = null
    return { ok: true, code: 803, msg: '登录成功', musicU: m ? m[1].slice(0, 10) + '…' : '' }
  }
  // 803 已在上方成功分支处理，此处不再重复判断
  if (code === 800 || code === 500) {
    const msg = code === 800 ? '二维码已过期' : json.msg || '登录失败'
    session = null
    return { ok: false, code, msg }
  }
  // 801 等待扫码 / 802 待确认
  const msg =
    code === 802
      ? json.nickname
        ? `已扫码，请在手机上确认（${json.nickname}）`
        : '已扫码，请在手机上确认'
      : '等待扫码'
  return { ok: false, code, msg }
}

async function status() {
  const cookie = getCookie()
  if (!cookie || !hasCookie()) return { ok: false, loggedIn: false }
  try {
    // 启动瞬间网络栈/代理可能还没就绪，状态查询失败一次不能直接把界面钉在“网络不可用”。
    // 只对传输层错误重试；无 Cookie、301 等业务结果不重试。
    const { json } = await withSourceRetry(
      () => post('/weapi/w/nuser/account/get', { csrf_token: '' }, getCookie()),
      {
        attempts: 2,
        baseDelay: 300,
        maxDelay: 900,
        label: 'netease-status',
        onRetry: (err, attempt) =>
          console.warn('[netease] 登录态查询失败，自动重试', attempt, errorMessage(err)),
      },
    )
    if (json.code === -1 && /响应解析失败/i.test(String(json.msg || ''))) {
      throw new Error('网易云登录态响应不是合法 JSON')
    }
    const profile = json?.profile
    if (json.code === 200 && profile) {
      return {
        ok: true,
        loggedIn: true,
        nickname: profile.nickname || '',
        userId: profile.userId || '',
      }
    }
    // 明确未登录（code 301 等）则清理本地 cookie
    if (json.code === 301) await clearCookie()
    return { ok: true, loggedIn: false }
  } catch {
    // 网络失败不能当成"已登录"，与 QQ 的 login-status 保持一致：只标记 offline/cached，loggedIn 保持 false，避免过期 Cookie 让个性化页一直空白。
    return {
      ok: true,
      loggedIn: false,
      validated: false,
      offline: true,
      cached: true,
      nickname: '',
    }
  }
}

/**
 * @param {import('electron').IpcMain} ipcMain
 */
function register(ipcMain) {
  ipcMain.handle('netease-qr-create', async () => {
    try {
      return await qrCreate()
    } catch (err) {
      return { ok: false, msg: errorMessage(err) }
    }
  })
  ipcMain.handle('netease-qr-check', async (_e, { sessionId } = {}) => {
    try {
      return await qrCheck(sessionId)
    } catch (err) {
      return { ok: false, code: 500, msg: errorMessage(err) }
    }
  })
  ipcMain.handle('netease-logout', async () => {
    const cleared = await clearCookie()
    if (cleared?.ok === false) return { ok: false, msg: '退出失败：凭据未能从磁盘清除' }
    session = null
    ++createSeq
    return { ok: true }
  })
  ipcMain.handle('netease-status', async () => {
    try {
      return await status()
    } catch (err) {
      return { ok: false, loggedIn: false, msg: errorMessage(err) }
    }
  })
}

// 导出底层 weapi 请求能力，供网易云音源模块（搜索/播放/歌词/推荐）复用同一套登录态
module.exports = {
  register,
  qrCreate,
  qrCheck,
  status,
  hasCookie,
  getCookie,
  clearCookie,
  post,
  weapi,
  mergeFromSetCookie,
}
