/* 安装态自动更新。开发态（app.isPackaged=false）直接跳过，避免本地调试时访问不存在的更新源；更新地址由部署环境变量提供，不在源码里硬编码占位 URL。
   检查与下载共用一套状态机：同一时刻只允许一次检查在飞，超时由本地 timer 兜底，迟到事件按 inFlight 丢弃。
   这样「启动时的后台检查」与「用户手动检查」不会互相把对方的 Promise 提前 resolve 掉。 */
const { app } = require('electron')
const { isPrivateHost } = require('./net/remote-guard.cjs')
const { errorMessage } = require('./lib/errors.cjs')

/*
 * electron-updater 只在安装态初始化更新器时才需要。主进程启动时先不加载它，
 * 让更新模块的解析成本落在窗口创建之后，而不是冷启动关键路径上。
 */
/** @type {typeof import('electron-updater').autoUpdater | null} */
let autoUpdaterInstance = null
function getAutoUpdater() {
  if (!autoUpdaterInstance) autoUpdaterInstance = require('electron-updater').autoUpdater
  return /** @type {NonNullable<typeof autoUpdaterInstance>} */ (autoUpdaterInstance)
}

/** @typedef {{ state: string, version: string, checkedAt: number, message: string, downloadProgress: number }} UpdateStatus */
/** @typedef {UpdateStatus & { configured: boolean, packaged: boolean, feedHost: string, publisherPinned: boolean }} UpdateSnapshot */
/** @typedef {UpdateSnapshot & { ok: boolean }} UpdateResult */

/** 一次检查最多等这么久；到点仍没有结果就按超时收尾，不让 UI 永远停在「检查中」。 */
const CHECK_TIMEOUT_MS = 20000

/**
 * 默认更新源：GitHub Release 的 latest 固定地址。
 * 该路径始终指向最新 tag 下上传的 latest.yml，不需要每次发版改代码；
 * 仍可被 XINGXING_UPDATE_URL 覆盖，覆盖值同样要过 validateFeedUrl 的 HTTPS/公网校验。
 */
const DEFAULT_FEED_URL = 'https://github.com/XLYNi/xingxing-music/releases/latest/download'

let configured = false
let feedHost = ''
let expectedPublisher = ''
/** 是否有一次 check 在飞。只有它为 true 时，updater 的检查类事件才被采纳。 */
let inFlight = false
/** 当前这次是否启动时的静默检查：失败不把设置页染红。 */
let silentCheck = false
/** @type {((value: UpdateResult) => void)|null} */
let pendingResolve = null
/** @type {NodeJS.Timeout|null} */
let checkTimer = null
/** @type {() => import('electron').BrowserWindow | null} */
let getWindow = () => null
let eventsBound = false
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
 * 结束一次检查。静默检查的错误降级成 idle，避免用户没点任何按钮就看到红字。
 * @param {Partial<UpdateStatus>} next
 */
function finish(next) {
  const wasSilent = silentCheck
  inFlight = false
  silentCheck = false
  if (checkTimer) {
    clearTimeout(checkTimer)
    checkTimer = null
  }
  const merged = { ...status, ...next, checkedAt: Date.now() }
  if (wasSilent && merged.state === 'error') {
    console.warn('[auto-update] 后台检查失败：', merged.message)
    status = { ...merged, state: 'idle', message: '' }
  } else {
    status = merged
  }
  broadcast()
  const resolve = pendingResolve
  pendingResolve = null
  if (resolve) resolve({ ok: status.state !== 'error', ...snapshot() })
}

/**
 * 下载期的错误：此时没有 inFlight，单独落状态，不影响检查状态机。
 * @param {unknown} err
 * @param {string} fallback
 */
function failDownload(err, fallback) {
  status = { ...status, state: 'error', message: errorMessage(err, fallback), checkedAt: Date.now() }
  broadcast()
}

function bindEvents() {
  if (eventsBound) return
  eventsBound = true
  const autoUpdater = getAutoUpdater()

  autoUpdater.on('checking-for-update', () => {
    if (!inFlight) return
    status = { ...status, state: 'checking', message: '正在检查更新' }
  })
  autoUpdater.on('update-available', (info) => {
    // 不在检查中的 available 属于迟到事件或外部触发，丢弃，否则会把「已是最新」翻回旧结论。
    if (!inFlight) return
    finish({
      state: 'available',
      version: String(info?.version || ''),
      message: '发现新版本',
      downloadProgress: 0,
    })
  })
  autoUpdater.on('update-not-available', (info) => {
    if (!inFlight) return
    finish({ state: 'latest', version: String(info?.version || app.getVersion()), message: '已是最新版本' })
  })
  autoUpdater.on('download-progress', (progress) => {
    if (status.state !== 'downloading') return
    status = {
      ...status,
      downloadProgress: Math.max(0, Math.min(100, Number(progress?.percent) || 0)),
      message: `正在下载更新 ${Math.round(Number(progress?.percent) || 0)}%`,
    }
    broadcast()
  })
  autoUpdater.on('update-downloaded', (info) => {
    const merged = {
      ...status,
      state: 'downloaded',
      version: String(info?.version || status.version || ''),
      downloadProgress: 100,
      message: '更新已下载，重启应用即可安装',
      checkedAt: Date.now(),
    }
    status = merged
    broadcast()
  })
  autoUpdater.on('error', (err) => {
    if (inFlight) {
      finish({ state: 'error', message: errorMessage(err, '检查失败') })
      return
    }
    // 下载阶段的 error 没有 inFlight，交给下载路径收尾。
    if (status.state === 'downloading') failDownload(err, '下载更新失败')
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
 * 发起一次检查；已在检查中则直接返回 false，由调用方决定怎么回话。
 * @param {boolean} silent
 */
function beginCheck(silent) {
  if (inFlight) return false
  const autoUpdater = getAutoUpdater()
  inFlight = true
  silentCheck = silent
  status = { ...status, state: 'checking', message: silent ? '' : '正在检查更新' }
  broadcast()
  checkTimer = setTimeout(() => {
    finish({ state: 'error', message: '检查更新超时，请稍后重试' })
  }, CHECK_TIMEOUT_MS)
  Promise.resolve(autoUpdater.checkForUpdates()).catch((err) => {
    if (!inFlight) return
    finish({ state: 'error', message: errorMessage(err, '检查失败') })
  })
  return true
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
  const feedUrl = validateFeedUrl(process.env.XINGXING_UPDATE_URL || DEFAULT_FEED_URL)
  if (!feedUrl) {
    status = { ...status, state: 'unconfigured', message: '更新源地址不合法，已跳过检查' }
    console.info('[auto-update] XINGXING_UPDATE_URL 未通过 HTTPS/公网校验，跳过检查')
    return false
  }
  try {
    const autoUpdater = getAutoUpdater()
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
    // 启动时静默检查一次：结果只更新状态，不弹系统通知、失败不打扰用户。
    beginCheck(true)
    return true
  } catch (err) {
    status = { ...status, state: 'error', message: errorMessage(err) }
    console.warn('[auto-update] 初始化失败', errorMessage(err))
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
      message: '更新源不可用，请检查网络或稍后重试',
    })
  }
  if (inFlight) return Promise.resolve({ ok: true, ...snapshot(), message: '正在检查更新' })
  return new Promise((resolve) => {
    // 先挂上 resolve 再发起，避免 updater 同步触发事件时这次 Promise 永远不落地。
    pendingResolve = resolve
    if (!beginCheck(false)) {
      pendingResolve = null
      resolve({ ok: true, ...snapshot(), message: '正在检查更新' })
    }
  })
}

async function downloadUpdateNow() {
  if (!app.isPackaged) return { ok: false, ...snapshot(), message: '开发模式不能下载更新' }
  if (!configured) return { ok: false, ...snapshot(), message: '未配置更新源' }
  if (status.state === 'downloading') return { ok: true, ...snapshot() }
  if (status.state === 'downloaded') return { ok: true, ...snapshot() }
  // 只有确认存在新版本才允许下载；否则 electron-updater 会去拉一个不存在的包。
  if (status.state !== 'available') {
    return { ok: false, ...snapshot(), message: '当前没有可下载的更新，请先检查更新' }
  }
  try {
    const autoUpdater = getAutoUpdater()
    status = { ...status, state: 'downloading', downloadProgress: 0, message: '准备下载更新' }
    broadcast()
    // 只在用户明确点击下载时调用；不打开 autoDownload，避免后台静默拉包。
    await autoUpdater.downloadUpdate()
    return { ok: true, ...snapshot() }
  } catch (err) {
    failDownload(err, '下载更新失败')
    return { ok: false, ...snapshot() }
  }
}

function installUpdateNow() {
  if (!app.isPackaged) return { ok: false, ...snapshot(), message: '开发模式不能安装更新' }
  if (status.state !== 'downloaded') return { ok: false, ...snapshot(), message: '更新包尚未下载完成' }
  const autoUpdater = getAutoUpdater()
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
