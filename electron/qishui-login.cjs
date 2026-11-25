// 汽水音乐扫码登录模块（Electron 主进程）
// 依赖 qishui-music-api（车机协议，CommonJS）。会话保存到项目根目录 qishui-session.json。
// 扫码走抖音 App；状态码对齐现有登录模块：200 成功 / 801 等待 / 802 待确认 / 800 过期 / 803 取消 / 500 错误。
const fs = require('fs')
const { createQishuiApi, createQishuiDeviceId, isQishuiDeviceId } = require('qishui-music-api')
const { dataFile } = require('./data-path.cjs')

const SESSION_PATH = dataFile('qishui-session.json')

// session store：内存镜像 + 同步revision，落盘到 qishui-session.json
let store = null
let currentSession = null
let revision = 0

function loadStore() {
  let deviceId = ''
  try {
    const saved = JSON.parse(fs.readFileSync(SESSION_PATH, 'utf-8'))
    if (saved && isQishuiDeviceId(saved.deviceId)) {
      deviceId = saved.deviceId
      currentSession = saved.session || null
    }
  } catch {}
  if (!deviceId) deviceId = createQishuiDeviceId()
  revision = 0
  store = {
    deviceId,
    get revision() { return revision },
    get: () => currentSession,
    set: (v) => { currentSession = v; revision++; persist() },
    clear: () => { currentSession = null; revision++; persist() },
  }
}

function persist() {
  try {
    fs.writeFileSync(SESSION_PATH, JSON.stringify({
      deviceId: store.deviceId,
      session: currentSession,
    }, null, 2), 'utf-8')
  } catch {}
}

let api = null
function getApi() {
  if (!store) loadStore()
  if (!api) api = createQishuiApi({ deviceId: store.deviceId, sessions: store, fetch: globalThis.fetch })
  return api
}

// 当前进行中的扫码会话 key
let qrKey = null

function register(ipcMain) {
  // 创建二维码
  ipcMain.handle('qishui-qr-create', async () => {
    try {
      const a = getApi()
      const k = await a.request('login_qr_key')
      if (!k.ok || !k.data?.key) return { ok: false, msg: k.error?.message || '创建二维码失败' }
      qrKey = k.data.key
      const qr = await a.request('login_qr_create', { key: qrKey })
      if (!qr.ok || !qr.data?.imageUrl) return { ok: false, msg: qr.error?.message || '生成二维码失败' }
      return { ok: true, qrimg: qr.data.imageUrl } // base64 data URL
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })

  // 轮询扫码状态
  ipcMain.handle('qishui-qr-check', async () => {
    if (!qrKey) return { ok: false, code: 800, msg: '二维码会话已失效，请重新获取' }
    try {
      const a = getApi()
      const res = await a.request('login_qr_check', { key: qrKey })
      if (!res.ok) return { ok: false, code: 500, msg: res.error?.message || '查询失败' }
      const state = res.data?.state
      if (state === 'confirmed') {
        qrKey = null
        return { ok: true, code: 200, msg: '登录成功' }
      }
      if (state === 'expired') { qrKey = null; return { ok: false, code: 800, msg: '二维码已过期' } }
      if (state === 'error') { qrKey = null; return { ok: false, code: 803, msg: '已取消登录' } }
      if (state === 'scanned') return { ok: false, code: 802, msg: '已扫码，请在手机上确认' }
      // waiting / new
      return { ok: false, code: 801, msg: '等待扫码' }
    } catch (err) {
      return { ok: false, code: 500, msg: err.message || String(err) }
    }
  })

  // 退出登录
  ipcMain.handle('qishui-logout', async () => {
    try { await getApi().request('logout') } catch {}
    qrKey = null
    return { ok: true }
  })

  // 查询登录态
  ipcMain.handle('qishui-status', async () => {
    if (!store) loadStore()
    if (!currentSession) return { ok: false, loggedIn: false }
    let nickname = ''
    try {
      const res = await getApi().request('login_status')
      const user = res?.data?.user || res?.data
      nickname = user?.nickname || user?.nickName || ''
    } catch {}
    return {
      ok: true,
      loggedIn: true,
      nickname: nickname || currentSession?.user?.nickname || '',
    }
  })
}

module.exports = { register, getApi }
