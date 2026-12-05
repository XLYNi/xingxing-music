/*
 * 自动更新状态机的主进程契约。
 * 这层平时只在安装态跑，靠「打包 + 真发一版」才能碰到，所以把事件顺序、超时、
 * 重复点击、下载阶段错误这些边界拆开单独钉，避免更新链路静默坏掉没人发现。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import Module from 'node:module'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/** @type {{ isPackaged: boolean, getVersion: () => string }} */
let stubApp = { isPackaged: true, getVersion: () => '1.0.0' }
/** @type {any} */
let stubUpdater = null

const origLoad = Module._load
Module._load = function patched(request, ...rest) {
  if (request === 'electron') return { app: stubApp }
  if (request === 'electron-updater') return { autoUpdater: stubUpdater }
  return origLoad.call(this, request, ...rest)
}

/** 造一个够用的 autoUpdater：事件总线 + 可以断言调用次数的几个方法。 */
function makeUpdater() {
  const up = new EventEmitter()
  up.autoDownload = true
  up.autoInstallOnAppQuit = true
  up.publisherName = ''
  up.feedCalls = []
  up.checkCalls = 0
  up.downloadCalls = 0
  up.quitCalls = []
  up.setFeedURL = (opts) => up.feedCalls.push(opts)
  up.checkForUpdates = () => {
    up.checkCalls += 1
    return Promise.resolve({})
  }
  up.downloadUpdate = async () => {
    up.downloadCalls += 1
  }
  up.quitAndInstall = (...args) => up.quitCalls.push(args)
  return up
}

/** 每个用例重建模块实例，避免 configured / 监听器跨用例串台。 */
function fresh({ packaged = true, version = '1.0.0' } = {}) {
  stubApp = { isPackaged: packaged, getVersion: () => version }
  stubUpdater = makeUpdater()
  delete require.cache[require.resolve('../electron/auto-update.cjs')]
  return require('../electron/auto-update.cjs')
}

const FEED = 'https://updates.example.com/feed'

function withFeed(m) {
  process.env.XINGXING_UPDATE_URL = FEED
  return m
}

function clearEnv() {
  delete process.env.XINGXING_UPDATE_URL
  delete process.env.XINGXING_UPDATE_PUBLISHER
}

/** 假窗口，记录主进程往前端推的状态。 */
function makeWindow(sink) {
  return {
    isDestroyed: () => false,
    webContents: { send: (channel, payload) => sink.push({ channel, payload }) },
  }
}

test('validateFeedUrl：只放行公网 HTTPS 443、无凭据', () => {
  const m = fresh()
  assert.equal(m.validateFeedUrl('http://updates.example.com/feed'), null)
  assert.equal(m.validateFeedUrl('https://user:pass@updates.example.com/feed'), null)
  assert.equal(m.validateFeedUrl('https://127.0.0.1/feed'), null)
  assert.equal(m.validateFeedUrl('https://192.168.1.10/feed'), null)
  assert.equal(m.validateFeedUrl('https://updates.example.com:8443/feed'), null)
  assert.equal(m.validateFeedUrl(''), null)
  assert.equal(m.validateFeedUrl('not a url'), null)
  const ok = m.validateFeedUrl(FEED)
  assert.equal(ok, FEED)
})

test('开发态直接跳过，不碰更新源', () => {
  const m = fresh({ packaged: false })
  withFeed(m)
  const ok = m.setupAutoUpdate(() => null)
  clearEnv()
  assert.equal(ok, false)
  assert.equal(m.getUpdateStatus().state, 'dev')
  assert.equal(stubUpdater.checkCalls, 0)
})

test('未设置环境变量时回落到 GitHub 默认源', () => {
  const m = fresh()
  clearEnv()
  const ok = m.setupAutoUpdate(() => null)
  assert.equal(ok, true)
  const s = m.getUpdateStatus()
  assert.equal(s.configured, true)
  assert.equal(s.feedHost, 'github.com')
  assert.deepEqual(stubUpdater.feedCalls[0], {
    provider: 'generic',
    url: 'https://github.com/XLYNi/xingxing-music/releases/latest/download',
  })
  // 收尾这次静默检查，别把 20s 超时定时器留给后面的用例
  stubUpdater.emit('update-not-available', { version: '1.0.0' })
})

test('合法配置：setFeedURL、关闭自动下载、启动时发起一次静默检查', () => {
  const m = fresh()
  withFeed(m)
  process.env.XINGXING_UPDATE_PUBLISHER = 'Xingxing Studio'
  const sent = []
  const ok = m.setupAutoUpdate(() => makeWindow(sent))
  clearEnv()
  assert.equal(ok, true)
  const s = m.getUpdateStatus()
  assert.equal(s.configured, true)
  assert.equal(s.feedHost, 'updates.example.com')
  assert.equal(s.publisherPinned, true)
  assert.equal(stubUpdater.publisherName, 'Xingxing Studio')
  assert.deepEqual(stubUpdater.feedCalls[0], { provider: 'generic', url: FEED })
  assert.equal(stubUpdater.autoDownload, false)
  assert.equal(stubUpdater.autoInstallOnAppQuit, false)
  assert.equal(stubUpdater.checkCalls, 1)
  assert.equal(s.state, 'checking')
  // 状态变化要推到渲染层
  assert.ok(sent.some((x) => x.channel === 'app-update-status'))
  // 收尾这次静默检查，别把 20s 超时定时器留给后面的用例
  stubUpdater.emit('update-not-available', { version: '1.0.0' })
})

test('发现新版本：available 记录版本号与广播', () => {
  const m = fresh()
  withFeed(m)
  const sent = []
  m.setupAutoUpdate(() => makeWindow(sent))
  clearEnv()
  stubUpdater.emit('update-available', { version: '1.4.2' })
  const s = m.getUpdateStatus()
  assert.equal(s.state, 'available')
  assert.equal(s.version, '1.4.2')
  assert.equal(s.downloadProgress, 0)
  assert.ok(sent.some((x) => x.payload.state === 'available'))
})

test('静默检查失败降级为 idle，不把设置页染红', () => {
  const m = fresh()
  withFeed(m)
  m.setupAutoUpdate(() => null)
  clearEnv()
  stubUpdater.emit('error', new Error('ENOTFOUND'))
  const s = m.getUpdateStatus()
  assert.equal(s.state, 'idle')
  assert.equal(s.message, '')
})

test('手动检查：拿到结果后 resolve，且不会与启动检查串台', async () => {
  const m = fresh()
  withFeed(m)
  m.setupAutoUpdate(() => null)
  clearEnv()
  // 启动那次先结束
  stubUpdater.emit('update-not-available', { version: '1.0.0' })
  assert.equal(m.getUpdateStatus().state, 'latest')

  const p = m.checkForUpdatesNow()
  assert.equal(stubUpdater.checkCalls, 2)
  stubUpdater.emit('update-available', { version: '1.1.0' })
  const r = await p
  assert.equal(r.ok, true)
  assert.equal(r.state, 'available')
  assert.equal(r.version, '1.1.0')
})

test('检查中重复点击不重复发起', async () => {
  const m = fresh()
  withFeed(m)
  m.setupAutoUpdate(() => null)
  clearEnv()
  stubUpdater.emit('update-not-available', { version: '1.0.0' })

  const p1 = m.checkForUpdatesNow()
  const callsAfterFirst = stubUpdater.checkCalls
  const r2 = await m.checkForUpdatesNow()
  assert.equal(stubUpdater.checkCalls, callsAfterFirst)
  assert.equal(r2.message, '正在检查更新')
  stubUpdater.emit('update-not-available', { version: '1.0.0' })
  await p1
})

test('静默检查超时退回 idle', async () => {
  const { mock } = await import('node:test')
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const m = fresh()
    withFeed(m)
    m.setupAutoUpdate(() => null)
    clearEnv()
    assert.equal(m.getUpdateStatus().state, 'checking')
    mock.timers.tick(20000)
    assert.equal(m.getUpdateStatus().state, 'idle')
  } finally {
    mock.timers.reset()
  }
})

test('手动检查超时返回 error，不让 Promise 悬着', async () => {
  const { mock } = await import('node:test')
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const m = fresh()
    withFeed(m)
    m.setupAutoUpdate(() => null)
    clearEnv()
    stubUpdater.emit('update-not-available', { version: '1.0.0' })
    const p = m.checkForUpdatesNow()
    mock.timers.tick(20000)
    const r = await p
    assert.equal(r.ok, false)
    assert.equal(r.state, 'error')
    assert.match(r.message, /超时/)
  } finally {
    mock.timers.reset()
  }
})

test('没有可下载版本时拒绝下载', async () => {
  const m = fresh()
  withFeed(m)
  m.setupAutoUpdate(() => null)
  clearEnv()
  stubUpdater.emit('update-not-available', { version: '1.0.0' })
  const r = await m.downloadUpdateNow()
  assert.equal(r.ok, false)
  assert.match(r.message, /没有可下载/)
  assert.equal(stubUpdater.downloadCalls, 0)
})

test('available → 下载 → 进度 → 已下载', async () => {
  const m = fresh()
  withFeed(m)
  m.setupAutoUpdate(() => null)
  clearEnv()
  stubUpdater.emit('update-available', { version: '2.0.0' })

  const start = await m.downloadUpdateNow()
  assert.equal(start.ok, true)
  assert.equal(stubUpdater.downloadCalls, 1)
  assert.equal(m.getUpdateStatus().state, 'downloading')

  stubUpdater.emit('download-progress', { percent: 42.4 })
  const mid = m.getUpdateStatus()
  assert.equal(mid.state, 'downloading')
  assert.equal(Math.round(mid.downloadProgress), 42)

  stubUpdater.emit('update-downloaded', { version: '2.0.0' })
  const done = m.getUpdateStatus()
  assert.equal(done.state, 'downloaded')
  assert.equal(done.downloadProgress, 100)
  assert.equal(done.version, '2.0.0')
})

test('下载失败落到 error，可再次检查', async () => {
  const m = fresh()
  withFeed(m)
  m.setupAutoUpdate(() => null)
  clearEnv()
  stubUpdater.emit('update-available', { version: '2.0.0' })
  stubUpdater.downloadUpdate = async () => {
    throw new Error('socket hang up')
  }
  const r = await m.downloadUpdateNow()
  assert.equal(r.ok, false)
  assert.equal(m.getUpdateStatus().state, 'error')
  assert.match(m.getUpdateStatus().message, /socket|下载/i)
})

test('安装：未下载拒绝，下载完成后走 quitAndInstall', async () => {
  const m = fresh()
  withFeed(m)
  m.setupAutoUpdate(() => null)
  clearEnv()
  const early = m.installUpdateNow()
  assert.equal(early.ok, false)

  stubUpdater.emit('update-available', { version: '2.0.0' })
  await m.downloadUpdateNow()
  stubUpdater.emit('update-downloaded', { version: '2.0.0' })
  const ok = m.installUpdateNow()
  assert.equal(ok.ok, true)
  await new Promise((r) => setImmediate(r))
  assert.equal(stubUpdater.quitCalls.length, 1)
  assert.deepEqual(stubUpdater.quitCalls[0], [false, true])
})

test('检查结束后迟到的 available 事件被丢弃', async () => {
  const m = fresh()
  withFeed(m)
  m.setupAutoUpdate(() => null)
  clearEnv()
  stubUpdater.emit('update-not-available', { version: '1.0.0' })
  assert.equal(m.getUpdateStatus().state, 'latest')
  stubUpdater.emit('update-available', { version: '9.9.9' })
  assert.equal(m.getUpdateStatus().state, 'latest')
  assert.equal(m.getUpdateStatus().version, '1.0.0')
})

test('开发态不能下载 / 安装', async () => {
  const m = fresh({ packaged: false })
  const d = await m.downloadUpdateNow()
  const i = m.installUpdateNow()
  assert.equal(d.ok, false)
  assert.equal(i.ok, false)
})

test('getUpdateStatus 不泄漏完整 feed 路径', () => {
  const m = fresh()
  withFeed(m)
  m.setupAutoUpdate(() => null)
  clearEnv()
  const s = m.getUpdateStatus()
  assert.equal(JSON.stringify(s).includes('/feed'), false)
  assert.equal(s.feedHost, 'updates.example.com')
  stubUpdater.emit('update-not-available', { version: '1.0.0' })
})
