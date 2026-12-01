import test from 'node:test'
import assert from 'node:assert/strict'
import integrity from '../electron/lx/audio-integrity.cjs'

function makeMp3Head(frameCount = 100) {
  const frameSize = 417
  const frame = Buffer.alloc(frameSize)
  frame[0] = 0xff
  frame[1] = 0xfb
  frame[2] = 0x90
  frame[3] = 0x00
  const frames = []
  for (let i = 0; i < frameCount; i += 1) frames.push(frame)
  return Buffer.concat(frames)
}

function makeFlacHead(durationSec = 240) {
  const buffer = Buffer.alloc(4 + 4 + 34)
  buffer.write('fLaC', 0, 'latin1')
  buffer[4] = 0x80
  buffer.writeUIntBE(34, 5, 3)
  const data = buffer.subarray(8, 42)
  const sampleRate = 44100
  const totalSamples = sampleRate * durationSec
  data[10] = (sampleRate >> 12) & 0xff
  data[11] = (sampleRate >> 4) & 0xff
  data[12] = ((sampleRate & 0x0f) << 4) | ((2 - 1) << 1) | ((16 - 1) >> 4)
  data[13] = (((16 - 1) & 0x0f) << 4) | Math.floor(totalSamples / 2 ** 32)
  data[14] = (totalSamples >>> 24) & 0xff
  data[15] = (totalSamples >>> 16) & 0xff
  data[16] = (totalSamples >>> 8) & 0xff
  data[17] = totalSamples & 0xff
  return buffer
}

function makeMp4Head(durationSec = 240) {
  const buffer = Buffer.alloc(40)
  buffer.writeUInt32BE(32, 0)
  buffer.write('mvhd', 4, 'latin1')
  buffer[8] = 0
  buffer.writeUInt32BE(1000, 20)
  buffer.writeUInt32BE(durationSec * 1000, 24)
  return buffer
}

test('落雪完整音频：明显短于曲目时长的文件判为试听', () => {
  assert.equal(integrity.isPreviewDuration(30, 240), true)
  assert.equal(integrity.isPreviewDuration(60, 120), true)
  assert.equal(integrity.isPreviewDuration(60, 240), true)
  assert.equal(integrity.isPreviewDuration(220, 240), false)
  assert.equal(integrity.isPreviewDuration(240, 240), false)
  assert.equal(integrity.isPreviewDuration(30, 30), false)
  assert.equal(integrity.isPreviewDuration(0, 240), false)
  assert.equal(integrity.isPreviewDuration(30, 40), false)
})

test('落雪完整音频：MP3 码率与文件大小可推出真实时长', () => {
  const head = makeMp3Head()
  const duration = integrity.parseMp3Duration(head, head.length)
  assert.ok(Math.abs(duration - 2.606) < 0.05, `unexpected duration ${duration}`)
  const estimated = integrity.estimateAudioDurationSec({
    head,
    format: 'mp3',
    bitrate: 128,
    contentLength: head.length,
  })
  assert.ok(Math.abs(estimated - duration) < 0.01)
})

test('落雪完整音频：FLAC STREAMINFO 与 MP4 mvhd 可直接读时长', () => {
  assert.ok(Math.abs(integrity.parseFlacDuration(makeFlacHead(240)) - 240) < 0.01)
  assert.ok(Math.abs(integrity.parseMp4Duration(makeMp4Head(180)) - 180) < 0.01)
})

test('落雪完整音频：试听提示包含实际与曲目时长', () => {
  const text = integrity.describePreview({
    actualDurationSec: 30,
    expectedDurationSec: 240,
  })
  assert.match(text, /完整音频/)
  assert.match(text, /30 秒/)
  assert.match(text, /240 秒/)
})
