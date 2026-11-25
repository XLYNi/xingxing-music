// 网易云音乐扫码登录模块（Electron 主进程）
// 自实现 weapi 加密（AES-CBC + RSA），不依赖重量级第三方包。
// 登录成功后把 MUSIC_U / __csrf 写入 netease-cookie.txt，供后续音源/歌词接口使用。
const https = require('https')
const crypto = require('crypto')
const fs = require('fs')
const QRCode = require('qrcode')
const { dataFile } = require('./data-path.cjs')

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

function aesEncrypt(text, secKey) {
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(secKey), Buffer.from(IV))
  return Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64')
}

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

function rsaEncrypt(text, pubKey, modulus) {
  const reversed = text.split('').reverse().join('')
  const textInt = BigInt('0x' + Buffer.from(reversed, 'utf8').toString('hex'))
  return modPow(textInt, BigInt('0x' + pubKey), BigInt('0x' + modulus))
    .toString(16)
    .padStart(256, '0')
}

function randomString(length) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let s = ''
  for (let i = 0; i < length; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

function weapi(object) {
  const text = JSON.stringify(object)
  const secretKey = randomString(16)
  const params = aesEncrypt(aesEncrypt(text, PRESET_KEY), secretKey)
  const encSecKey = rsaEncrypt(secretKey, PUBLIC_KEY, MODULUS)
  return new URLSearchParams({ params, encSecKey }).toString()
}

// ---------- 网络 ----------
function post(pathname, payload, cookie) {
  const body = weapi(payload)
  return new Promise((resolve, reject) => {
    const headers = {
      'User-Agent': UA,
      Referer: 'https://music.163.com/',
      Origin: 'https://music.163.com',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body),
      Cookie: cookie || 'os=pc; appver=2.10.13',
    }
    const req = https.request(
      { hostname: 'music.163.com', port: 443, path: pathname, method: 'POST', headers },
      (res) => {
        let data = ''
        res.on('data', (c) => (data += c))
        res.on('end', () => {
          let json
          try {
            json = JSON.parse(data)
          } catch {
            json = { code: -1, msg: '响应解析失败', raw: data.slice(0, 200) }
          }
          resolve({ json, setCookie: res.headers['set-cookie'] || [] })
        })
      }
    )
    req.on('error', reject)
    req.setTimeout(12000, () => {
      req.destroy()
      reject(new Error('请求超时'))
    })
    req.write(body)
    req.end()
  })
}

// ---------- Cookie 管理 ----------
function getCookie() {
  try {
    return fs.readFileSync(COOKIE_PATH, 'utf-8').trim()
  } catch {
    return ''
  }
}

function hasCookie() {
  return /MUSIC_U=/.test(getCookie())
}

function clearCookie() {
  try {
    fs.writeFileSync(COOKIE_PATH, '', 'utf-8')
  } catch {}
}

function pickCookies(setCookieArr) {
  const picked = {}
  for (const line of setCookieArr) {
    const m = /^([^=]+)=([^;]*)/.exec(line)
    if (!m) continue
    const key = m[1].trim()
    if (key === 'MUSIC_U' || key === '__csrf') picked[key] = m[2]
  }
  return picked
}

function saveFromSetCookie(setCookieArr) {
  const picked = pickCookies(setCookieArr)
  if (!picked.MUSIC_U) return false
  const parts = [`MUSIC_U=${picked.MUSIC_U}`]
  if (picked.__csrf) parts.push(`__csrf=${picked.__csrf}`)
  fs.writeFileSync(COOKIE_PATH, parts.join('; '), 'utf-8')
  return true
}

// ---------- 登录流程 ----------
// 当前进行中的二维码会话
let session = null

async function qrCreate() {
  const { json } = await post('/weapi/login/qrcode/unikey', { type: 1, csrf_token: '' })
  if (json.code !== 200 || !json.unikey) {
    return { ok: false, msg: '获取登录 key 失败：' + (json.msg || json.code) }
  }
  const unikey = json.unikey
  session = { key: unikey }
  const qrUrl = `https://music.163.com/login?codekey=${unikey}`
  const qrimg = await QRCode.toDataURL(qrUrl, {
    width: 220,
    margin: 1,
    color: { dark: '#2b2b38', light: '#ffffff' },
  })
  return { ok: true, qrimg, url: qrUrl }
}

async function qrCheck() {
  if (!session || !session.key) {
    return { ok: false, code: 800, msg: '二维码会话已失效，请重新获取' }
  }
  const { json, setCookie } = await post('/weapi/login/qrcode/client/login', {
    key: session.key,
    type: 1,
    csrf_token: '',
  })
  const code = json.code
  if (code === 803) {
    saveFromSetCookie(setCookie)
    const m = /MUSIC_U=([^;]+)/.exec(getCookie())
    session = null
    return { ok: true, code: 803, msg: '登录成功', musicU: m ? m[1].slice(0, 10) + '…' : '' }
  }
  // P1-14：803 已在上方成功分支处理，此处不再重复判断
  if (code === 800 || code === 500) {
    const msg = code === 800 ? '二维码已过期' : json.msg || '登录失败'
    session = null
    return { ok: false, code, msg }
  }
  // 801 等待扫码 / 802 待确认
  const msg = code === 802
    ? (json.nickname ? `已扫码，请在手机上确认（${json.nickname}）` : '已扫码，请在手机上确认')
    : '等待扫码'
  return { ok: false, code, msg }
}

async function status() {
  const cookie = getCookie()
  if (!cookie || !hasCookie()) return { ok: false, loggedIn: false }
  try {
    const { json } = await post('/weapi/w/nuser/account/get', { csrf_token: '' }, cookie)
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
    if (json.code === 301) clearCookie()
    return { ok: true, loggedIn: false }
  } catch {
    // 网络失败时保留本地登录态，不做否定判断
    const m = /MUSIC_U=([^;]+)/.exec(cookie)
    return {
      ok: true,
      loggedIn: true,
      cached: true,
      nickname: m ? '已登录（离线）' : '',
    }
  }
}

function register(ipcMain) {
  ipcMain.handle('netease-qr-create', async () => {
    try {
      return await qrCreate()
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
  ipcMain.handle('netease-qr-check', async () => {
    try {
      return await qrCheck()
    } catch (err) {
      return { ok: false, code: 500, msg: err.message || String(err) }
    }
  })
  ipcMain.handle('netease-logout', async () => {
    clearCookie()
    session = null
    return { ok: true }
  })
  ipcMain.handle('netease-status', async () => {
    try {
      return await status()
    } catch (err) {
      return { ok: false, loggedIn: false, msg: err.message || String(err) }
    }
  })
}

// 导出底层 weapi 请求能力，供网易云音源模块（搜索/播放/歌词/推荐）复用同一套登录态
module.exports = { register, qrCreate, qrCheck, status, hasCookie, getCookie, clearCookie, post, weapi }
