import assert from 'node:assert/strict'
import test from 'node:test'
import { applyStartAt, armClipSeek, waitForAudioReady } from '../src/lib/audioLoad.js'

class FakeAudio extends EventTarget {
  constructor({ readyState = 0, duration = NaN, play = null } = {}) {
    super()
    this.readyState = readyState
    this.duration = duration
    this.currentTime = 0
    this.playCalls = 0
    this.playImpl = play
  }

  play() {
    this.playCalls++
    if (this.playImpl) return this.playImpl()
    return Promise.resolve()
  }
}

test('waitForAudioReady：autoplay 等 canplay，play 拒绝时不能假成功', async () => {
  const audio = new FakeAudio()
  const ready = waitForAudioReady(audio, { autoplay: true })
  audio.dispatchEvent(new Event('canplay'))
  await ready

  const blocked = new Error('blocked')
  const rejectedAudio = new FakeAudio({ play: () => Promise.reject(blocked) })
  await assert.rejects(waitForAudioReady(rejectedAudio, { autoplay: true }), /blocked/)
})

test('waitForAudioReady：暂停态等 loadedmetadata，已有 metadata 时立即完成', async () => {
  const audio = new FakeAudio({ readyState: 1 })
  await waitForAudioReady(audio, { autoplay: false })
  assert.equal(audio.playCalls, 0)
})

test('waitForAudioReady：超时与令牌失效都会拒绝', async () => {
  await assert.rejects(waitForAudioReady(new FakeAudio(), { autoplay: false, timeoutMs: 5 }), /音频加载超时/)
  await assert.rejects(
    waitForAudioReady(new FakeAudio({ readyState: 1 }), {
      autoplay: false,
      isStale: () => true,
    }),
    /已取消/,
  )
})

test('armClipSeek：整首音频按片段起点跳转，预览文件与短文件不跳', () => {
  const full = new FakeAudio({ readyState: 0, duration: 200 })
  const seek = armClipSeek(full, { clipStartMs: 30000 })
  assert.equal(typeof seek, 'function')
  full.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(full.currentTime, 30)

  const preview = new FakeAudio({ readyState: 0, duration: 200 })
  armClipSeek(preview, { clipStartMs: 30000, preview: true })
  preview.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(preview.currentTime, 0)

  const short = new FakeAudio({ readyState: 0, duration: 25 })
  armClipSeek(short, { clipStartMs: 30000 })
  short.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(short.currentTime, 0)
})

test('armClipSeek：metadata 已可读时立即补 seek，并返回 null', () => {
  const audio = new FakeAudio({ readyState: 1, duration: 200 })
  const seek = armClipSeek(audio, { clipStartMs: 30000 })
  assert.equal(seek, null)
  assert.equal(audio.currentTime, 30)
})

test('applyStartAt：断点夹在真实时长内，非法值归零', () => {
  const audio = new FakeAudio({ duration: 100 })
  assert.equal(applyStartAt(audio, 30), 30)
  assert.equal(audio.currentTime, 30)
  assert.equal(applyStartAt(audio, 200), 100)
  assert.equal(applyStartAt(audio, 0), 0)
})
