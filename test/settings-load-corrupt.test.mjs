import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-settings-corrupt-'))
process.env.XINGXING_DATA_DIR = dir

const require = createRequire(import.meta.url)
const sanitize = require('../electron/store/settings-sanitize.cjs')
const { loadAppSettings } = require('../electron/store/settings-load.cjs')

const settingsFile = sanitize.APP_SETTINGS_FILE

const defaults = () => ({
  closeAction: 'quit',
  theme: 'light',
  fontScale: 1,
  liquidGlass: 0.5,
  mediaKeys: false,
  reduceMotion: false,
  audioQuality: { ...sanitize.AUDIO_QUALITY_DEFAULT },
  playback: { ...sanitize.PLAYBACK_DEFAULT },
  downloads: { ...sanitize.DOWNLOAD_DEFAULT },
  cache: { ...sanitize.CACHE_DEFAULT },
  system: { ...sanitize.SYSTEM_DEFAULT },
  sources: sanitize.sanitizeSourceSettings(sanitize.SOURCES_DEFAULT),
  libraryWatch: sanitize.sanitizeLibraryWatchSettings(sanitize.LIBRARY_WATCH_DEFAULT),
  shortcuts: { ...sanitize.SHORTCUT_DEFAULT },
  lyrics: { ...sanitize.LYRICS_DEFAULT },
})

test.after(() => {
  delete process.env.XINGXING_DATA_DIR
  fs.rmSync(dir, { recursive: true, force: true })
})

test('设置文件 JSON 损坏：先备份原件再回落默认值', async () => {
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true })
  const broken = '{"theme":"dark",'
  fs.writeFileSync(settingsFile, broken)
  const out = await loadAppSettings(defaults())
  assert.equal(out.theme, 'light')
  assert.equal(out.liquidGlass, 0.5)
  const backups = fs.readdirSync(path.dirname(settingsFile)).filter((name) => name.includes('.corrupt-'))
  assert.equal(backups.length, 1)
  assert.equal(fs.readFileSync(path.join(path.dirname(settingsFile), backups[0]), 'utf8'), broken)
  // 主文件此时仍是原件，后续写盘前备份已保住用户内容。
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), broken)
})

test('设置文件根节点不是对象：同样备份并回落默认值', async () => {
  fs.writeFileSync(settingsFile, '[1,2,3]')
  const out = await loadAppSettings(defaults())
  assert.equal(out.theme, 'light')
  const backups = fs.readdirSync(path.dirname(settingsFile)).filter((name) => name.includes('.corrupt-'))
  assert.equal(backups.length, 2)
  const saved = backups.map((name) => fs.readFileSync(path.join(path.dirname(settingsFile), name), 'utf8'))
  assert.ok(saved.includes('[1,2,3]'))
})

test('设置文件合法：保留白名单字段并丢弃未知键', async () => {
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({
      theme: 'dark',
      fontScale: 1.1,
      liquidGlass: 0.8,
      audioQuality: { qq: 'lossless' },
      unknownKey: 'drop',
    }),
  )
  const out = await loadAppSettings(defaults())
  assert.equal(out.theme, 'dark')
  assert.equal(out.fontScale, 1.1)
  assert.equal(out.liquidGlass, 0.8)
  assert.equal(out.audioQuality.qq, 'lossless')
  assert.equal(out.schemaVersion, sanitize.APP_SETTINGS_SCHEMA)
  assert.equal('unknownKey' in out, false)
  const backups = fs.readdirSync(path.dirname(settingsFile)).filter((name) => name.includes('.corrupt-'))
  assert.equal(backups.length, 2)
})
