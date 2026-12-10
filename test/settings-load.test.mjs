import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeUISettingsPayload, resolveTheme } from '../src/lib/settingsLoad.js'
import { createOptimisticChanger } from '../src/lib/settingsSave.js'
import {
  DEFAULT_DOWNLOAD_PREFS,
  DEFAULT_LIBRARY_WATCH,
  DEFAULT_PLAYBACK_PREFS,
  DEFAULT_SOURCE_PREFS,
  DEFAULT_SYSTEM_PREFS,
} from '../src/lib/settingsNormalize.js'

test('设置加载：空负载落回全部默认值', () => {
  const s = normalizeUISettingsPayload(null)
  assert.equal(s.theme, 'light')
  assert.equal(s.liquidGlass, 0.5)
  assert.deepEqual(s.playback, DEFAULT_PLAYBACK_PREFS)
  assert.deepEqual(s.downloads, DEFAULT_DOWNLOAD_PREFS)
  assert.deepEqual(s.system, DEFAULT_SYSTEM_PREFS)
  assert.deepEqual(s.sources, DEFAULT_SOURCE_PREFS)
  assert.deepEqual(s.libraryWatch, DEFAULT_LIBRARY_WATCH)
  assert.equal(s.mediaKeys, false)
  assert.equal(s.reduceMotion, false)
})

test('设置加载：旧版 reduceTransparency 等价于最不透明档位', () => {
  assert.equal(normalizeUISettingsPayload({ reduceTransparency: true }).liquidGlass, 1)
  // 显式 liquidGlass 优先于旧开关，越界值夹到 0–1。
  assert.equal(normalizeUISettingsPayload({ liquidGlass: 2, reduceTransparency: true }).liquidGlass, 1)
  assert.equal(normalizeUISettingsPayload({ liquidGlass: -1 }).liquidGlass, 0)
  assert.equal(normalizeUISettingsPayload({ liquidGlass: Number.NaN }).liquidGlass, 0.5)
})

test('设置加载：主题接受 dark/system，其余一律 light', () => {
  assert.equal(normalizeUISettingsPayload({ theme: 'dark' }).theme, 'dark')
  assert.equal(normalizeUISettingsPayload({ theme: 'light' }).theme, 'light')
  assert.equal(normalizeUISettingsPayload({ theme: 'system' }).theme, 'system')
  assert.equal(normalizeUISettingsPayload({ theme: 'blue' }).theme, 'light')
  assert.equal(normalizeUISettingsPayload({ theme: undefined }).theme, 'light')
})

test('主题解析：system 跟随系统明暗，显式值不受系统影响', () => {
  assert.equal(resolveTheme('system', true), 'dark')
  assert.equal(resolveTheme('system', false), 'light')
  assert.equal(resolveTheme('dark', false), 'dark')
  assert.equal(resolveTheme('light', true), 'light')
  // 未知值按浅色兜底，不把非法字符串写进 data-theme。
  assert.equal(resolveTheme('blue', true), 'light')
})

test('设置加载：偏好对象缺字段时补齐默认值，已存字段保留', () => {
  const s = normalizeUISettingsPayload({
    playback: { crossfadeMs: 300 },
    downloads: { concurrency: 6 },
    system: { autoLaunch: true },
  })
  assert.equal(s.playback.crossfadeMs, 300)
  assert.equal(s.playback.defaultMode, DEFAULT_PLAYBACK_PREFS.defaultMode)
  assert.equal(s.downloads.concurrency, 6)
  assert.equal(s.downloads.dir, '')
  assert.equal(s.system.autoLaunch, true)
  assert.equal(s.system.minimizeToTray, false)
})

test('设置加载：音源与监听目录走规范化，快捷键补齐默认项', () => {
  const s = normalizeUISettingsPayload({
    sources: { enabled: { tx: false }, order: ['kg', 'tx'] },
    libraryWatch: { folders: ['  ', '/music', '/music2'] },
    shortcuts: {},
  })
  assert.deepEqual(s.sources.order, ['kg', 'tx', 'wy', 'kw'])
  assert.equal(s.sources.enabled.tx, false)
  assert.deepEqual(s.libraryWatch.folders, ['/music', '/music2'])
  assert.equal(typeof s.shortcuts.playPause, 'string')
})

test('设置写盘：成功时先落本地再发 patch', async () => {
  const calls = []
  const ref = { current: { fadeInMs: 0 } }
  const states = []
  const change = createOptimisticChanger({
    ref,
    set: (v) => states.push(v),
    key: 'playback',
    failMessage: '播放设置保存失败',
    save: (patch, msg) => {
      calls.push({ patch, msg })
      return Promise.resolve({ ok: true })
    },
  })
  await change({ fadeInMs: 200 })
  assert.deepEqual(ref.current, { fadeInMs: 200 })
  assert.deepEqual(states.at(-1), { fadeInMs: 200 })
  assert.deepEqual(calls[0].patch, { playback: { fadeInMs: 200 } })
  assert.equal(calls[0].msg, '播放设置保存失败')
})

test('设置写盘：失败时回滚本地状态并原样返回结果', async () => {
  const ref = { current: { fadeInMs: 100 } }
  const states = []
  const change = createOptimisticChanger({
    ref,
    set: (v) => states.push(v),
    key: 'playback',
    failMessage: '播放设置保存失败',
    save: () => Promise.resolve({ ok: false, msg: '磁盘只读' }),
  })
  const r = await change({ fadeInMs: 300 })
  assert.equal(r.ok, false)
  assert.deepEqual(ref.current, { fadeInMs: 100 })
  assert.deepEqual(states.at(-1), { fadeInMs: 100 })
})

test('设置写盘：sendWhole 发归一化后的完整值，而不是补丁', async () => {
  const calls = []
  const ref = { current: { enabled: { tx: true }, order: ['tx'] } }
  const change = createOptimisticChanger({
    ref,
    set: () => {},
    key: 'sources',
    failMessage: '音源设置保存失败',
    save: (patch) => {
      calls.push(patch)
      return Promise.resolve({ ok: true })
    },
    normalize: (next) => ({ ...next, order: [...next.order, 'wy'] }),
    sendWhole: true,
  })
  await change({ enabled: { tx: false } })
  assert.deepEqual(calls[0].sources.order, ['tx', 'wy'])
  assert.equal(calls[0].sources.enabled.tx, false)
})
