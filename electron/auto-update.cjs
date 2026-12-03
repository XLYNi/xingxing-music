/* 安装态自动更新。开发态（app.isPackaged=false）直接跳过，避免本地调试时访问不存在的更新源；更新地址由部署环境变量提供，不在源码里硬编码占位 URL。 */
const { app } = require('electron')
const { autoUpdater } = require('electron-updater')
const { isPrivateHost } = require('./net/remote-guard.cjs')

/** @typedef {{ state: string, version: string, checkedAt: number, message: string, downloadProgress: number }} UpdateStatus */
/** @typedef {UpdateStatus & { configured: boolean, packaged: boolean, feedHost: string, publisherPinned: boolean }} UpdateSnapshot */
/** @typedef {UpdateSnapshot & { ok: boolean }} UpdateResult */

let configured = false
let feedHost = ''
let expectedPublisher = ''
/** @type {((value: UpdateResult) => void)|null} */
let pendingResolve = null
/** @type {NodeJS.Timeout|null} */
let pendingTimer = null
let checkDeadline = 0
/** @type {() => import('electron').BrowserWindow | null} */
let getWindow = () => null
/** @type {UpdateStatus} */
let status = { state: 'idle', version: '', checkedAt: 0, message: '', downloadProgress: 0 }

function snapshot() {
  // feedHost 只暴露主机名，不把完整 feed 路径/查询串带到渲染层。
  return {
    ...status,
    configured,
    packaged: app.isPackaged,
    feedHost,
    publisherPinned: Boolean(expectedPublisher),
  }
}

function broadcast() {
  const win = getWindow()
  if (win && !win.isDestroyed()) win.webContents.send('app-update-status', snapshot())
}

/**
 * @param {Partial<UpdateStatus>} next
 */
function settle(next) {
  status = { ...status, ...next, checkedAt: Date.now() }
  broadcast()
  if (pendingResolve) {
    const resolve = pendingResolve
    pendingResolve = null
    if (pendingTimer) clearTimeout(pendingTimer)
    pendingTimer = null
    resolve({ ok: next.state !== 'error', ...snapshot() })
  }
}

function bindEvents() {
  // 超时后旧检查仍可能迟到事件；已在 error 且没有等待中的 check 时忽略。
  const staleCheck = () => !pendingResolve && status.state === 'error' && Date.now() > checkDeadline
  autoUpdater.on('checking-for-update', () => {
    status = { ...status, state: 'checking', message: '' }
  })
  autoUpdater.on('update-available', (info) => {
    if (staleCheck()) return
    settle({
      state: 'available',
      version: String(info?.version || ''),
      message: '发现新版本',
      downloadProgress: 0,
    })
  })
  autoUpdater.on('update-not-available', (info) => {
    if (staleCheck()) return
    settle({ state: 'latest', version: String(info?.version || app.getVersion()), message: '已是最新版本' })
  })
  autoUpdater.on('download-progress', (progress) => {
    status = {
      ...status,
      state: 'downloading',
      downloadProgress: Math.max(0, Math.min(100, Number(progress?.percent) || 0)),
      message: `正在下载更新 ${Math.round(Number(progress?.percent) || 0)}%`,
    }
    broadcast()
  })
  autoUpdater.on('update-downloaded', (info) => {
    settle({
      state: 'downloaded',
      version: String(info?.version || status.version || ''),
      downloadProgress: 100,
      message: '更新已下载，重启应用即可安装',
    })
  })
  autoUpdater.on('error', (err) => {
    if (staleCheck()) return
    settle({ state: 'error', message: String(err?.message || err || '检查失败') })
  })
}

/**
 * @param {unknown} raw
 */
function validateFeedUrl(raw) {
  let u
  try {
    u = new URL(String(raw || '').trim())
  } catch {
    return null
  }
  // 更新源必须是有 TLS 的公网地址；不允许 http、内网/本机、带账号密码的 URL。
  // 未签名的 generic feed 一旦被劫持就等于远程执行，这里先把“可被中间人替换”的入口关掉。
  if (u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  if (isPrivateHost(u.hostname)) return null
  if (u.port && u.port !== '443') return null
  return u.href
}

/**
 * @param {() => import('electron').BrowserWindow | null} windowGetter
 */
function setupAutoUpdate(windowGetter) {
  if (typeof windowGetter === 'function') getWindow = windowGetter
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
    // 有证书的发布流程可设 XINGXING_UPDATE_PUBLISHER；electron-updater 会用它校验 Windows 安装包签名。
    // 未设置时保持“只检查、不自动安装”的降级路径，不伪装有签名校验。
    const publisherName = String(process.env.XINGXING_UPDATE_PUBLISHER || '').trim()
    expectedPublisher = publisherName
    if (publisherName) /** @type {{ publisherName?: string }} */ (autoUpdater).publisherName = publisherName
    bindEvents()
    configured = true
    autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl })
    feedHost = new URL(feedUrl).host
    // 只检查、不自动下载/安装。generic provider 没有平台签名校验，自动安装等于信任任意 feed；后续若接入签名发布流程，再显式打开这两项。
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    checkDeadline = Date.now() + 20000
    autoUpdater.checkForUpdatesAndNotify().catch((err) => {
      status = { ...status, state: 'error', message: String(err?.message || err) }
      console.warn('[auto-update] 检查失败', err?.message || err)
    })
    return true
  } catch (err) {
    status = { ...status, state: 'error', message: err instanceof Error ? err.message : String(err) }
    console.warn('[auto-update] 初始化失败', err instanceof Error ? err.message : err)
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
    checkDeadline = Date.now() + 20000
    pendingTimer = setTimeout(() => {
      settle({ state: 'error', message: '检查更新超时，请稍后重试' })
    }, 20000)
    status = { ...status, state: 'checking', message: '正在检查更新' }
    broadcast()
    Promise.resolve(autoUpdater.checkForUpdates()).catch((err) => {
      settle({ state: 'error', message: String(err?.message || err || '检查失败') })
    })
  })
}

async function downloadUpdateNow() {
  if (!app.isPackaged) return { ok: false, ...snapshot(), message: '开发模式不能下载更新' }
  if (!configured) return { ok: false, ...snapshot(), message: '未配置更新源' }
  if (status.state === 'downloading') return { ok: true, ...snapshot() }
  if (status.state === 'downloaded') return { ok: true, ...snapshot() }
  try {
    status = { ...status, state: 'downloading', downloadProgress: 0, message: '准备下载更新' }
    broadcast()
    // 只在用户明确点击下载时调用；不打开 autoDownload，避免后台静默拉包。
    await autoUpdater.downloadUpdate()
    return { ok: true, ...snapshot() }
  } catch (err) {
    settle({ state: 'error', message: err instanceof Error ? err.message : String(err || '下载更新失败') })
    return { ok: false, ...snapshot() }
  }
}

function installUpdateNow() {
  if (status.state !== 'downloaded') return { ok: false, ...snapshot(), message: '更新包尚未下载完成' }
  // isSilent=false 让安装器显示进度，isForceRunAfter=true 安装完自动拉起应用。
  setImmediate(() => autoUpdater.quitAndInstall(false, true))
  return { ok: true, ...snapshot(), message: '正在重启安装更新' }
}

module.exports = {
  setupAutoUpdate,
  checkForUpdatesNow,
  downloadUpdateNow,
  installUpdateNow,
  getUpdateStatus: snapshot,
  validateFeedUrl,
}
