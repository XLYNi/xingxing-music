import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createSettings, sanitizeLyricsSettings } = require('../electron/store/settings.cjs')

test('桌面歌词设置：默认值', () => {
  assert.deepEqual(sanitizeLyricsSettings(undefined), {
    fontLevel: 0,
    scale: 1,
    layout: 'double',
    palette: 'dusk',
    locked: false,
    pin: true,
    opacity: 1,
    offset: 0,
    configured: false,
  })
})

test('桌面歌词设置：整体缩放夹在 0.7..2，保留两位小数', () => {
  assert.equal(sanitizeLyricsSettings({ scale: 1.35 }).scale, 1.35)
  assert.equal(sanitizeLyricsSettings({ scale: 0.1 }).scale, 0.7)
  assert.equal(sanitizeLyricsSettings({ scale: 3 }).scale, 2)
  assert.equal(sanitizeLyricsSettings({ scale: 1.234 }).scale, 1.23)
  assert.equal(sanitizeLyricsSettings({ scale: Number.NaN }).scale, 1)
  assert.equal(sanitizeLyricsSettings({ scale: '1.5' }).scale, 1)
})

test('桌面歌词设置：字号夹在 -2..4，只接受整数', () => {
  assert.equal(sanitizeLyricsSettings({ fontLevel: 4 }).fontLevel, 4)
  assert.equal(sanitizeLyricsSettings({ fontLevel: -2 }).fontLevel, -2)
  assert.equal(sanitizeLyricsSettings({ fontLevel: 9 }).fontLevel, 4)
  assert.equal(sanitizeLyricsSettings({ fontLevel: -9 }).fontLevel, -2)
  assert.equal(sanitizeLyricsSettings({ fontLevel: 1.5 }).fontLevel, 0)
  assert.equal(sanitizeLyricsSettings({ fontLevel: '3' }).fontLevel, 0)
})

test('桌面歌词设置：排版与配色只收白名单', () => {
  assert.equal(sanitizeLyricsSettings({ layout: 'single' }).layout, 'single')
  assert.equal(sanitizeLyricsSettings({ layout: 'triple' }).layout, 'double')
  assert.equal(sanitizeLyricsSettings({ palette: 'moon' }).palette, 'moon')
  assert.equal(sanitizeLyricsSettings({ palette: 'neon' }).palette, 'dusk')
})

test('桌面歌词设置：文字不透明度下限 0.35，上限 1', () => {
  assert.equal(sanitizeLyricsSettings({ opacity: 0.6 }).opacity, 0.6)
  assert.equal(sanitizeLyricsSettings({ opacity: 0 }).opacity, 0.35)
  assert.equal(sanitizeLyricsSettings({ opacity: 2 }).opacity, 1)
  assert.equal(sanitizeLyricsSettings({ opacity: Number.NaN }).opacity, 1)
  assert.equal(sanitizeLyricsSettings({ opacity: '0.5' }).opacity, 1)
})

test('桌面歌词设置：开关只认布尔，configured 只认 true', () => {
  const cleaned = sanitizeLyricsSettings({ locked: 'yes', pin: 0, configured: 'yes' })
  assert.equal(cleaned.locked, false)
  assert.equal(cleaned.pin, true)
  assert.equal(cleaned.configured, false)
  assert.equal(sanitizeLyricsSettings({ configured: true }).configured, true)
})

test('桌面歌词设置：主进程默认值带 lyrics，且与设置页同形', () => {
  const settings = createSettings({
    getMainWindow: () => null,
    getLyricsWindow: () => null,
    onCloseActionChanged: () => {},
  })
  assert.deepEqual(settings.get().lyrics, sanitizeLyricsSettings(undefined))
})
