import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  normalizeShortcut,
  normalizeShortcuts,
  shortcutFromEvent,
  matchesShortcut,
} from '../src/lib/shortcutKeys.js'

const require = createRequire(import.meta.url)
const {
  sanitizeAudioQuality,
  sanitizePlaybackSettings,
  sanitizeDownloadSettings,
  sanitizeCacheSettings,
  sanitizeSystemSettings,
  sanitizeSourceSettings,
  sanitizeLibraryWatchSettings,
  sanitizeShortcuts,
  themeBackground,
} = require('../electron/store/settings.cjs')

test('窗口底色：跟随系统时按系统明暗解析，显式主题不受系统影响', () => {
  assert.equal(themeBackground('system', true), '#191b28')
  assert.equal(themeBackground('system', false), '#f7f7f5')
  // 缺省第二参时按浅色兜底，避免单测或无窗口场景拿到 undefined。
  assert.equal(themeBackground('system'), '#f7f7f5')
  assert.equal(themeBackground('dark', false), '#191b28')
  assert.equal(themeBackground('light', true), '#f7f7f5')
})

test('播放设置：默认值稳定，未知字段不落盘', () => {
  assert.deepEqual(sanitizePlaybackSettings(undefined), {
    defaultMode: 'order',
    restoreSession: true,
    autoSkipFailed: false,
    fadeInMs: 0,
    crossfadeMs: 0,
    outputDevice: '',
  })
  const clean = sanitizePlaybackSettings({ defaultMode: 'nope', fadeInMs: 123, extra: 1 })
  assert.equal(clean.defaultMode, 'order')
  assert.equal(clean.fadeInMs, 0)
  assert.equal(clean.crossfadeMs, 0)
  assert.equal('extra' in clean, false)
})

test('播放设置：模式、淡入档位与输出设备白名单', () => {
  assert.equal(sanitizePlaybackSettings({ defaultMode: 'shuffle' }).defaultMode, 'shuffle')
  assert.equal(sanitizePlaybackSettings({ fadeInMs: 200 }).fadeInMs, 200)
  assert.equal(sanitizePlaybackSettings({ fadeInMs: 500 }).fadeInMs, 500)
  assert.equal(sanitizePlaybackSettings({ fadeInMs: 300 }).fadeInMs, 0)
  assert.equal(sanitizePlaybackSettings({ crossfadeMs: 4000 }).crossfadeMs, 4000)
  assert.equal(sanitizePlaybackSettings({ crossfadeMs: 3000 }).crossfadeMs, 0)
  assert.equal(sanitizePlaybackSettings({ crossfadeMs: 6000 }).crossfadeMs, 6000)
  assert.equal(sanitizePlaybackSettings({ outputDevice: 'x'.repeat(300) }).outputDevice.length, 200)
  assert.equal(sanitizePlaybackSettings({ restoreSession: false }).restoreSession, false)
  assert.equal(sanitizePlaybackSettings({ autoSkipFailed: true }).autoSkipFailed, true)
})

test('音质设置：汽水接受标准/高品质，无损等未开放档位回退标准', () => {
  assert.equal(sanitizeAudioQuality({ qishui: 'high' }).qishui, 'high')
  assert.equal(sanitizeAudioQuality({ qishui: 'standard' }).qishui, 'standard')
  assert.equal(sanitizeAudioQuality({ qishui: 'lossless' }).qishui, 'standard')
  assert.equal(sanitizeAudioQuality({ qishui: 'hires' }).qishui, 'standard')
})

test('下载设置：只接受绝对目录与 1..3 的整数并发', () => {
  const dir = path.join(os.tmpdir(), 'xx-settings-download')
  assert.equal(sanitizeDownloadSettings({ dir }).dir, dir)
  assert.equal(sanitizeDownloadSettings({ dir: 'relative/path' }).dir, '')
  assert.equal(sanitizeDownloadSettings({ dir: '\0bad' }).dir, '')
  assert.equal(sanitizeDownloadSettings({ concurrency: 1 }).concurrency, 1)
  assert.equal(sanitizeDownloadSettings({ concurrency: 3 }).concurrency, 3)
  assert.equal(sanitizeDownloadSettings({ concurrency: 0 }).concurrency, 3)
  assert.equal(sanitizeDownloadSettings({ concurrency: 4 }).concurrency, 3)
  assert.equal(sanitizeDownloadSettings({ concurrency: 2.5 }).concurrency, 3)
})

test('缓存设置：默认开启 2GB，只接受 1/2/5/10GB 与绝对目录', () => {
  assert.deepEqual(sanitizeCacheSettings(undefined), { enabled: true, limitGb: 2, dir: '' })
  assert.deepEqual(sanitizeCacheSettings({ enabled: false, limitGb: 5 }), {
    enabled: false,
    limitGb: 5,
    dir: '',
  })
  assert.deepEqual(sanitizeCacheSettings({ enabled: 'yes', limitGb: 3 }), {
    enabled: true,
    limitGb: 2,
    dir: '',
  })
  const dir = path.join(os.tmpdir(), 'xx-settings-cache')
  assert.equal(sanitizeCacheSettings({ dir }).dir, dir)
  assert.equal(sanitizeCacheSettings({ dir: 'relative/cache' }).dir, '')
})

test('系统设置：开机自启、最小化到托盘与全局热键只认布尔', () => {
  assert.deepEqual(sanitizeSystemSettings(undefined), {
    autoLaunch: false,
    minimizeToTray: false,
    globalShortcuts: false,
  })
  assert.deepEqual(
    sanitizeSystemSettings({ autoLaunch: true, minimizeToTray: true, globalShortcuts: true }),
    {
      autoLaunch: true,
      minimizeToTray: true,
      globalShortcuts: true,
    },
  )
  assert.deepEqual(
    sanitizeSystemSettings({ autoLaunch: 'true', minimizeToTray: 1, globalShortcuts: 'yes' }),
    {
      autoLaunch: false,
      minimizeToTray: false,
      globalShortcuts: false,
    },
  )
})

test('音源设置：平台开关只认布尔，顺序去重并补齐四家', () => {
  assert.deepEqual(sanitizeSourceSettings(undefined), {
    enabled: { tx: true, wy: true, kw: true, kg: true },
    order: ['tx', 'wy', 'kw', 'kg'],
  })
  const clean = sanitizeSourceSettings({
    enabled: { tx: false, wy: 'no', kw: true, kg: false },
    order: ['kg', 'kg', 'nope', 'tx'],
  })
  assert.deepEqual(clean.enabled, { tx: false, wy: true, kw: true, kg: false })
  assert.deepEqual(clean.order, ['kg', 'tx', 'wy', 'kw'])
  assert.deepEqual(sanitizeSourceSettings({ order: ['wy'] }).order, ['wy', 'tx', 'kw', 'kg'])
})

test('曲库监听：只收绝对路径，去重并限制 8 个目录', () => {
  const a = path.join(os.tmpdir(), 'xx-watch-a')
  const b = path.join(os.tmpdir(), 'xx-watch-b')
  assert.deepEqual(sanitizeLibraryWatchSettings(undefined), { folders: [] })
  const clean = sanitizeLibraryWatchSettings({ folders: [a, a, 'relative', b] })
  assert.deepEqual(clean.folders, [a, b])
  const many = Array.from({ length: 10 }, (_, i) => path.join(os.tmpdir(), `xx-watch-${i}`))
  assert.equal(sanitizeLibraryWatchSettings({ folders: many }).folders.length, 8)
})

test('快捷键：默认稳定，非法组合回退，冲突不落盘', () => {
  const defaults = sanitizeShortcuts(undefined)
  assert.equal(defaults.playPause, 'Space')
  assert.equal(defaults.focusSearch, 'Control+KeyF')
  const clean = sanitizeShortcuts({
    next: 'Control+ArrowRight',
    prev: 'ArrowRight', // 与默认 next 冲突：设置层不做跨项冲突裁决，交给设置页拦截
    bogus: 'Control+KeyQ',
    mute: 'KeyQ', // 裸字母不允许
  })
  assert.equal(clean.next, 'Control+ArrowRight')
  assert.equal(clean.prev, 'ArrowRight')
  assert.equal('bogus' in clean, false)
  assert.equal(clean.mute, 'KeyM')
  assert.equal(sanitizeShortcuts({ playPause: 'Escape' }).playPause, 'Space')
})

test('快捷键：录制、规范化与匹配使用同一套写法', () => {
  const e = {
    code: 'ArrowRight',
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
  }
  assert.equal(shortcutFromEvent(e), 'Control+ArrowRight')
  assert.equal(matchesShortcut(e, 'Control+ArrowRight'), true)
  assert.equal(matchesShortcut(e, 'ArrowRight'), false)
  assert.equal(normalizeShortcuts({ next: 'Shift+ArrowRight' }).next, 'Shift+ArrowRight')
  assert.equal(normalizeShortcuts({ next: 'KeyQ' }).next, 'ArrowRight')
  assert.equal(
    shortcutFromEvent({ code: 'Slash', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true }),
    'Shift+Slash',
  )
  // macOS Cmd 统一归一为 Control：录制不再产出 Control+Meta 双修饰，匹配与旧数据（Meta+…）同义。
  const cmd = { code: 'KeyF', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false }
  assert.equal(shortcutFromEvent(cmd), 'Control+KeyF')
  assert.equal(matchesShortcut(cmd, 'Control+KeyF'), true)
  assert.equal(matchesShortcut(cmd, 'Meta+KeyF'), true)
  assert.equal(normalizeShortcut('Meta+KeyF'), 'Control+KeyF')
  assert.equal(normalizeShortcut('Control+Meta+KeyF'), null)
})
