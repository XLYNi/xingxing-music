// QQ 音乐扫码登录模块（Electron 主进程）
// 依赖 qqmusic-api-enhanced（ESM），通过动态 import 加载。
// 登录成功后把 Cookie 写入 qq-cookie.txt，供 qqmusic.cjs 的播放/歌词接口使用。
const path = require('path')
const fs = require('fs')
const { dataFile } = require('./data-path.cjs')

const COOKIE_PATH = dataFile('qq-cookie.txt')
const PKG_PATH = path.join(__dirname, '..', 'node_modules', 'qqmusic-api-enhanced', 'main.js')

let apiPromise = null
function getApi() {
  if (!apiPromise) {
    apiPromise = import('file://' + PKG_PATH.replace(/\\/g, '/'))
  }
  return apiPromise
}

// 当前进行中的二维码会话（单实例）
let session = null

function saveCookie(cookieStr) {
  fs.writeFileSync(COOKIE_PATH, cookieStr.trim(), 'utf-8')
}

function clearCookie() {
  try {
    fs.writeFileSync(COOKIE_PATH, '', 'utf-8')
  } catch {}
}

function hasCookie() {
  try {
    return fs.readFileSync(COOKIE_PATH, 'utf-8').trim().length > 0
  } catch {
    return false
  }
}

function register(ipcMain) {
  // 创建二维码（默认 QQ 扫码）
  ipcMain.handle('login-qr-create', async (_e, type = 'qq') => {
    try {
      const api = await getApi()
      const res = await api.login_qr_create({ type })
      const body = res.body || {}
      if (!body.qrimg || (!body.qrsig && !body.uuid)) {
        return { ok: false, msg: '创建二维码失败：' + (body.message || '未知错误') }
      }
      session = {
        type,
        qrsig: body.qrsig,
        ptqrtoken: body.ptqrtoken,
        uuid: body.uuid,
        qrcodeID: body.qrcodeID || body.key,
        guid: body.guid,
      }
      return {
        ok: true,
        qrimg: body.qrimg, // base64 data URL，直接放进 <img src>
        url: body.url,
      }
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })

  // 轮询扫码状态
  ipcMain.handle('login-qr-check', async () => {
    if (!session) return { ok: false, code: 800, msg: '二维码会话已失效，请重新获取' }
    try {
      const api = await getApi()
      const query = { type: session.type, qrsig: session.qrsig, ptqrtoken: session.ptqrtoken, uuid: session.uuid, qrcodeID: session.qrcodeID, guid: session.guid }
      const res = await api.login_qr_check(query)
      const body = res.body || {}
      const code = body.code
      if (code === 200) {
        // 登录成功：保存 cookie
        if (body.cookieStr) saveCookie(body.cookieStr)
        session = null
        return { ok: true, code: 200, uin: body.uin || '', msg: '登录成功' }
      }
      if (code === 800 || code === 803 || code === 500) {
        const msg = code === 800 ? '二维码已过期' : code === 803 ? '已取消登录' : (body.message || '登录失败')
        session = null
        return { ok: false, code, msg }
      }
      // 801 等待扫码 / 802 待确认
      return { ok: false, code, msg: body.message || (code === 802 ? '已扫码，请在手机上确认' : '等待扫码') }
    } catch (err) {
      return { ok: false, code: 500, msg: err.message || String(err) }
    }
  })

  // 退出登录：清空 cookie
  ipcMain.handle('login-logout', async () => {
    clearCookie()
    session = null
    return { ok: true }
  })

  // 查询登录态（含 uin）
  ipcMain.handle('login-status', async () => {
    const cookieStr = hasCookie()
      ? fs.readFileSync(COOKIE_PATH, 'utf-8').trim()
      : ''
    if (!cookieStr) return { ok: false, loggedIn: false }
    // 从 cookie 里提取 uin 供界面显示
    const m = /(?:^|;\s*)uin=(\d+)/.exec(cookieStr)
    let validated = false
    try {
      const api = await getApi()
      const res = await api.login_status({ cookie: cookieStr })
      validated = res?.body?.code === 200 || res?.body?.loggedIn === true || !!res?.body?.userInfo
    } catch {
      validated = true // 网络失败时不做否定判断，保留本地登录态
    }
    return { ok: true, loggedIn: validated, uin: m ? m[1] : '', validated }
  })
}

module.exports = { register, hasCookie, saveCookie, clearCookie }
