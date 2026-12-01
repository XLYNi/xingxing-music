/* 安装态自动更新。开发态（app.isPackaged=false）直接跳过，避免本地调试时访问不存在的更新源；更新地址由部署环境变量提供，不在源码里硬编码占位 URL。 */
const { app } = require('electron')
const { autoUpdater } = require('electron-updater')
const { isPrivateHost } = require('./net/remote-guard.cjs')

let configured = false
let pendingResolve = null
let pendingTimer = null
let status = { state: 'idle', version: '', checkedAt: 0, message: '' }

function snapshot() {
  return { ...status, configured, packaged: app.isPackaged }
}

function settle(next) {
  status = { ...status, ...next, checkedAt: Date.now() }
  if (pendingResolve) {
    const resolve = pendingResolve
    pendingResolve = null
    if (pendingTimer) clearTimeout(pendingTimer)
    pendingTimer = null
    resolve({ ok: next.state !== 'error', ...snapshot() })
  }
}

function bindEvents() {
  autoUpdater.on('checking-for-update', () => {
    status = { ...status, state: 'checking', message: '' }
  })
  autoUpdater.on('update-available', (info) => {
    settle({ state: 'available', version: String(info?.version || ''), message: '发现新版本' })
  })
  autoUpdater.on('update-not-available', (info) => {
    settle({ state: 'latest', version: String(info?.version || app.getVersion()), message: '已是最新版本' })
  })
  autoUpdater.on('error', (err) => {
    settle({ state: 'error', message: String(err?.message || err || '检查失败') })
  })
}

function validateFeedUrl(raw) {
  let u
  try { u = new URL(String(raw || '').trim()) } catch (_) { return null }
  // 更新源必须是有 TLS 的公网地址；不允许 http、内网/本机、带账号密码的 URL。
  // 未签名的 generic feed 一旦被劫持就等于远程执行，这里先把“可被中间人替换”的入口关掉。
  if (u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  if (isPrivateHost(u.hostname)) return null
  if (u.port && u.port !== '443') return null
  return u.href
}

function setupAutoUpdate() {
  if (!app.isPackaged) {
    status = { ...status, state: 'dev', message: '开发模式不检查应用更新' }
    return false
  }
  const feedUrl = validateFeedUrl(process.env.XINGXING_UPDATE_URL)
  if (!feedUrl) {
    status = { ...status, state: 'unconfigured', message: '未配置更新源 XINGXING_UPDATE_URL' }
    console.info('[auto-update] 未配置合法的 HTTPS XINGXING_UPDATE_URL，跳过检查')
    return false
  }
  try {
    bindEvents()
    configured = true
    autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl })
    // 只检查、不自动下载/安装。generic provider 没有平台签名校验，自动安装等于信任任意 feed；后续若接入签名发布流程，再显式打开这两项。
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.checkForUpdatesAndNotify().catch((err) => {
      status = { ...status, state: 'error', message: String(err?.message || err) }
      console.warn('[auto-update] 检查失败', err?.message || err)
    })
    return true
  } catch (err) {
    status = { ...status, state: 'error', message: String(err?.message || err) }
    console.warn('[auto-update] 初始化失败', err?.message || err)
    return false
  }
}

function checkForUpdatesNow() {
  if (!app.isPackaged) {
    return Promise.resolve({ ok: false, ...snapshot(), message: '开发模式不检查应用更新' })
  }
  if (!configured) {
    return Promise.resolve({
      ok: false,
      ...snapshot(),
      state: 'unconfigured',
      message: '未配置更新源；打包时设置 HTTPS 的 XINGXING_UPDATE_URL 后才可用',
    })
  }
  if (pendingResolve) return Promise.resolve({ ok: true, ...snapshot(), message: '正在检查更新' })
  return new Promise((resolve) => {
    pendingResolve = resolve
    pendingTimer = setTimeout(() => {
      settle({ state: 'error', message: '检查更新超时，请稍后重试' })
    }, 20000)
    status = { ...status, state: 'checking', message: '正在检查更新' }
    Promise.resolve(autoUpdater.checkForUpdates()).catch((err) => {
      settle({ state: 'error', message: String(err?.message || err || '检查失败') })
    })
  })
}

module.exports = { setupAutoUpdate, checkForUpdatesNow, getUpdateStatus: snapshot, validateFeedUrl }
