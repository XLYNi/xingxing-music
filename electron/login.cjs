// QQ 音乐扫码登录模块（Electron 主进程）
// 依赖 qqmusic-api-enhanced（ESM），通过动态 import 加载。
// 登录成功后把 Cookie 写入 qq-cookie.txt，供 qqmusic.cjs 的播放/歌词接口使用。
const crypto = require('crypto')
const { dataFile } = require('./data-path.cjs')
const secureStore = require('./secure-store.cjs')
const { loadQqMusicApi } = require('./lib/qqmusic-package.cjs')

const COOKIE_PATH = dataFile('qq-cookie.txt')

/** @typedef {{ qrimg?: string, qrsig?: string, ptqrtoken?: string, uuid?: string, qrcodeID?: string, key?: string, guid?: string, message?: string, url?: string, cookieStr?: string, uin?: string|number, code?: number }} QqQrBody */
/** @typedef {{ id: string, type: string, qrsig?: string, ptqrtoken?: string, uuid?: string, qrcodeID?: string, guid?: string }} QqLoginSession */
/** @typedef {{ login_qr_create: (params: { type: string }) => Promise<{ body?: QqQrBody }>, login_qr_check: (params: { type: string, qrsig?: string, ptqrtoken?: string, uuid?: string, qrcodeID?: string, guid?: string }) => Promise<{ body?: QqQrBody }>, login_status: (params: { cookie: string }) => Promise<{ body?: { code?: number, loggedIn?: boolean, userInfo?: unknown } }> }} QqLoginApi */

/** @type {Promise<QqLoginApi>|null} */
let apiPromise = null
function getApi() {
  if (!apiPromise) {
    apiPromise = /** @type {Promise<QqLoginApi>} */ (/** @type {unknown} */ (loadQqMusicApi()))
      // 加载失败不能把 rejected Promise 永久缓存，否则之后每次都直接失败，连重试机会都没有
      .catch((err) => {
        apiPromise = null
        throw err
      })
  }
  return apiPromise
}

// 当前进行中的二维码会话（单实例）
/** @type {QqLoginSession|null} */
let session = null
let createSeq = 0

/** @param {string} cookieStr */
function saveCookie(cookieStr) {
  return secureStore.write(COOKIE_PATH, cookieStr.trim())
}

function clearCookie() {
  // 返回持久化结果：调用方必须等磁盘清干净才能报退出成功。
  try {
    return secureStore.write(COOKIE_PATH, '')
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function hasCookie() {
  try {
    return secureStore.read(COOKIE_PATH).trim().length > 0
  } catch {
    return false
  }
}

/**
 * @param {import('electron').IpcMain} ipcMain
 */
function register(ipcMain) {
  // 创建二维码（默认 QQ 扫码）
  ipcMain.handle(
    'login-qr-create',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: {type?: string}) => Promise<unknown>} */
    async (_e, { type = 'qq' } = {}) => {
      const seq = ++createSeq
      try {
        const api = await getApi()
        const res = await api.login_qr_create({ type })
        const body = res.body || {}
        // 并发创建时只有最后一次请求能写入会话；先返回的旧响应不能抢占。
        if (seq !== createSeq) return { ok: false, code: 409, msg: '已被更新的二维码取代' }
        if (!body.qrimg || (!body.qrsig && !body.uuid)) {
          return { ok: false, msg: '创建二维码失败：' + (body.message || '未知错误') }
        }
        session = {
          // 每次创建二维码都发唯一会话 id；旧轮询/旧窗口不能查到新会话。
          id: crypto.randomUUID(),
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
          sessionId: session.id,
        }
      } catch (err) {
        return { ok: false, msg: err instanceof Error ? err.message : String(err) }
      }
    },
  )

  // 轮询扫码状态
  ipcMain.handle(
    'login-qr-check',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: {sessionId?: string}) => Promise<unknown>} */
    async (_e, { sessionId } = {}) => {
      if (!session) return { ok: false, code: 800, msg: '二维码会话已失效，请重新获取' }
      // 必须匹配当前会话；缺 id 或旧窗口的 id 一律按过期处理。
      if (sessionId !== session.id) return { ok: false, code: 409, msg: '二维码会话已更新，请以当前弹窗为准' }
      try {
        const api = await getApi()
        const query = {
          type: session.type,
          qrsig: session.qrsig,
          ptqrtoken: session.ptqrtoken,
          uuid: session.uuid,
          qrcodeID: session.qrcodeID,
          guid: session.guid,
        }
        const res = await api.login_qr_check(query)
        const body = res.body || {}
        const code = body.code
        if (code === 200) {
          // 登录成功：先确认 Cookie 真正落盘，再报登录成功；写失败保留会话可重试。
          if (!body.cookieStr) {
            return { ok: false, code: 500, msg: '登录成功但服务端没有返回凭据，请重试' }
          }
          const saved = await saveCookie(body.cookieStr)
          if (!saved?.ok) {
            return { ok: false, code: 500, msg: '登录成功但凭据保存失败：' + (saved?.error || '未知错误') }
          }
          session = null
          return { ok: true, code: 200, uin: body.uin || '', msg: '登录成功' }
        }
        if (code === 800 || code === 803 || code === 500) {
          const msg = code === 800 ? '二维码已过期' : code === 803 ? '已取消登录' : body.message || '登录失败'
          session = null
          return { ok: false, code, msg }
        }
        // 801 等待扫码 / 802 待确认
        return {
          ok: false,
          code,
          msg: body.message || (code === 802 ? '已扫码，请在手机上确认' : '等待扫码'),
        }
      } catch (err) {
        return { ok: false, code: 500, msg: err instanceof Error ? err.message : String(err) }
      }
    },
  )

  // 退出登录：清空 cookie
  ipcMain.handle('login-logout', async () => {
    const prev = hasCookie() ? secureStore.read(COOKIE_PATH) : ''
    const cleared = await clearCookie()
    if (!cleared?.ok) {
      // 磁盘清理失败不能只清内存就报成功，否则重启后旧 Cookie 又“登录”回来。
      // 尽量把内存缓存恢复成旧值并返回失败，让界面保留登录态并提示重试。
      if (prev) {
        try {
          await secureStore.write(COOKIE_PATH, prev)
        } catch {}
      }
      return { ok: false, msg: '退出失败：凭据未能从磁盘清除：' + (cleared?.error || '未知错误') }
    }
    session = null
    // 退出登录时作废仍在途的二维码创建响应。
    ++createSeq
    return { ok: true }
  })

  // 查询登录态（含 uin）
  ipcMain.handle('login-status', async () => {
    const cookieStr = hasCookie() ? secureStore.read(COOKIE_PATH).trim() : ''
    if (!cookieStr) return { ok: false, loggedIn: false }
    // 从 cookie 里提取 uin 供界面显示
    const m = /(?:^|;\s*)uin=(\d+)/.exec(cookieStr)
    let validated = false
    let offline = false
    try {
      const api = await getApi()
      const res = await api.login_status({ cookie: cookieStr })
      validated = res?.body?.code === 200 || res?.body?.loggedIn === true || !!res?.body?.userInfo
    } catch {
      // 网络失败不能当作"已登录"：旧 Cookie 可能早已过期，误报会让个性化页一直空着
      offline = true
    }
    return { ok: true, loggedIn: validated, uin: m ? m[1] : '', validated, offline, present: true }
  })
}

module.exports = { register, hasCookie, saveCookie, clearCookie }
