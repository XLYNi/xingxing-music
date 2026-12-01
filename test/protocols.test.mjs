import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
process.env.XINGXING_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-protocols-'))
const protocols = require('../electron/net/protocols.cjs')

test('local-audio 只认盘符绝对路径与音频扩展名', async () => {
  assert.equal(protocols.isDriveAudioPath('C:\\Music\\a.mp3'), true)
  assert.equal(protocols.isDriveAudioPath('c:/Music/a.flac'), true)
  assert.equal(protocols.isDriveAudioPath('\\\\server\\share\\a.mp3'), false)
  assert.equal(protocols.isDriveAudioPath('/tmp/a.mp3'), false)
  assert.equal(protocols.isAudioPath('a.mp3'), true)
  assert.equal(protocols.isAudioPath('a.txt'), false)
})

test('只有登记过的真实音频路径才能通过白名单', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-audio-'))
  const file = path.join(dir, 'demo.mp3')
  fs.writeFileSync(file, 'not really audio')
  assert.equal(await protocols.isAllowedAudioPath(file), false)
  protocols.rememberLocalAudioPath(file)
  assert.equal(await protocols.isAllowedAudioPath(file), true)
  assert.equal(await protocols.isAllowedAudioPath(path.join(dir, 'other.mp3')), false)
  fs.rmSync(dir, { recursive: true, force: true })
})
