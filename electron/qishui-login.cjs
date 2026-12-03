// 汽水音乐扫码登录（Electron 主进程）
// 底层：qishui-music-api 车机开放协议。二维码来自 open.douyin.com/oauth/get_qrcode，授权确认走 open.qishui.com 的 access_code →
// ticket-guard 交换，全程不经过 PC 轮询链路。
// 库内部：login_qr_key 建会话 → login_qr_create 取图片 → login_qr_check 轮询，确认后自动 sessions.set（qishui-client 里已挂加密落盘）。
// 状态码沿用现有登录模块：200 成功 / 801 等待 / 802 待确认 / 800 过期 / 803 取消 / 500 错误。
const crypto = require('crypto')
const { call, isLoggedIn, currentUser, errCode, clearSession } = require('./qishui-client.cjs')
const secureStore = require('./secure-store.cjs')
const { errorMessage } = require('./lib/errors.cjs')

// 每次二维码建独立会话，旧弹窗的轮询不能作用到新码。
/** @type {{ key: string, id: string, seq: number }|null} */
let qrSession = null
let createSeq = 0

/**
 * @param {import('electron').IpcMain} ipcMain
 */
function register(ipcMain) {
  // 创建二维码：先建车机扫码会话拿 key，再用 key 取 PNG data URL。
  ipcMain.handle('qishui-qr-create', async () => {
    const seq = ++createSeq
    try {
      const started = /** @type {{key?: string}} */ (await call('login_qr_key'))
      const key = started?.key
      if (!key) return { ok: false, msg: '创建二维码失败' }
      if (seq !== createSeq) return { ok: false, code: 409, msg: '已被更新的二维码取代' }
      const qr = /** @type {{imageUrl?: string}} */ (await call('login_qr_create', { key }))
      if (seq !== createSeq) return { ok: false, code: 409, msg: '已被更新的二维码取代' }
      // 新码覆盖旧 key，避免扫新码却轮询旧会话。
      qrSession = { key, id: crypto.randomUUID(), seq }
      return { ok: true, qrimg: qr?.imageUrl || '', qrurl: '', sessionId: qrSession.id }
    } catch (err) {
      return { ok: false, msg: String(errCode(err) || errorMessage(err)) }
    }
  })

  // 轮询扫码状态
  ipcMain.handle(
    'qishui-qr-check',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: {sessionId?: string}) => Promise<{ok: boolean, code?: number, msg?: string}>} */
    async (_e, { sessionId } = {}) => {
      if (!qrSession) return { ok: false, code: 800, msg: '二维码会话已失效，请重新获取' }
      if (sessionId !== qrSession.id)
        return { ok: false, code: 409, msg: '二维码会话已更新，请以当前弹窗为准' }
      const qrKey = qrSession.key
      try {
        const res = /** @type {{state?: string}} */ (await call('login_qr_check', { key: qrKey }))
        const state = res?.state
        if (state === 'confirmed') {
          qrSession = null
          // 库的 sessions.set 已写缓存，这里刷盘确保重启后登录态还在。
          const flushed = await secureStore.flush()
          if (!isLoggedIn() || flushed?.ok === false) {
            return { ok: false, code: 500, msg: '登录态写入失败，请重试' }
          }
          return { ok: true, code: 200, msg: '登录成功' }
        }
        if (state === 'expired') {
          qrSession = null
          return { ok: false, code: 800, msg: '二维码已过期' }
        }
        if (state === 'error') {
          qrSession = null
          return { ok: false, code: 803, msg: '已取消登录' }
        }
        if (state === 'scanned') return { ok: false, code: 802, msg: '已扫码，请在手机上确认' }
        // waiting / new
        return { ok: false, code: 801, msg: '等待扫码' }
      } catch (err) {
        // 库在 key 过期时会抛 unavailable：转成"重新获取"，不要让用户干等。
        if (/** @type {{code?: string}} */ (err)?.code === 'unavailable') qrSession = null
        return {
          ok: false,
          code: 500,
          msg: String(errCode(err) || errorMessage(err)),
        }
      }
    },
  )

  // 退出登录：库的 logout 会 sessions.clear 并自动落盘。
  ipcMain.handle('qishui-logout', async () => {
    try {
      await call('logout')
      const flushed = await secureStore.flush()
      if (flushed?.ok === false) {
        return {
          ok: false,
          msg: '退出登录未完全落盘，请重试：' + (flushed.failures?.[0]?.error || '未知错误'),
        }
      }
      qrSession = null
      ++createSeq
      return { ok: true }
    } catch {
      // 远端 logout 失败也必须清本地会话；否则离线时永远退不出去。
      try {
        clearSession()
        await secureStore.flush()
      } catch {}
      qrSession = null
      ++createSeq
      return {
        ok: true,
        localOnly: true,
        msg: '已在本机退出汽水音乐，远端会话将在联网后失效',
      }
    }
  })

  // 查询登录态：login_status 会按库规则续期；明确鉴权失败时库会 clear 会话。
  ipcMain.handle('qishui-status', async () => {
    if (!isLoggedIn()) return { ok: false, loggedIn: false }
    let nickname = currentUser()?.nickname || ''
    let loggedIn = true
    try {
      const user = /** @type {import('qishui-music-api').QishuiUser} */ (await call('login_status'))
      if (user?.nickname) nickname = user.nickname
      loggedIn = isLoggedIn()
    } catch {
      // 网络失败不改变登录态；库只在明确鉴权码时清会话。
      loggedIn = isLoggedIn()
    }
    return loggedIn ? { ok: true, loggedIn: true, nickname } : { ok: false, loggedIn: false }
  })
}

module.exports = { register, isLoggedIn, getApi: require('./qishui-client.cjs').getApi }
