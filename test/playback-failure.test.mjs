import assert from 'node:assert/strict'
import test from 'node:test'
import { handlePlayFailure } from '../src/lib/playbackFailure.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function makeAudio(overrides = {}) {
  const audio = {
    src: 'bad://source',
    currentTime: 0,
    duration: 0,
    paused: false,
    readyState: 1,
    removed: 0,
    loaded: 0,
    played: 0,
    removeAttribute(name) {
      if (name === 'src') {
        this.removed += 1
        this.src = ''
      }
    },
    load() {
      this.loaded += 1
    },
    addEventListener() {},
    removeEventListener() {},
    async play() {
      this.played += 1
      this.paused = false
    },
    ...overrides,
  }
  return audio
}

function makeHarness(overrides = {}) {
  const calls = {
    buffering: [],
    playing: [],
    playErr: [],
    next: [],
  }
  const failedTrackRef = { current: null }
  const autoSkipChainRef = { current: 0 }
  const params = {
    audio: makeAudio(),
    crossfadeGhost: null,
    bufferingRef: { current: true },
    setIsBuffering: (v) => calls.buffering.push(v),
    setIsPlaying: (v) => calls.playing.push(v),
    valid: () => true,
    cancelAudioFade: () => {},
    failedTrackRef,
    track: { key: 'bad' },
    index: 4,
    lastErr: new Error('boom'),
    setPlayErr: (v) => calls.playErr.push(v),
    autoSkipChainRef,
    playlistRef: { current: [{ key: 'a' }, { key: 'b' }, { key: 'c' }] },
    nextTrackRef: {
      current: (opts) => calls.next.push(opts),
    },
    ...overrides,
  }
  return { params, calls, failedTrackRef, autoSkipChainRef }
}

test('handlePlayFailure：撤掉坏源、停播并记录可重试现场，不再恢复上一首', async () => {
  const { params, calls, failedTrackRef } = makeHarness()

  handlePlayFailure(params)
  await sleep(700)

  assert.equal(params.audio.src, '')
  assert.equal(params.audio.removed, 1)
  assert.equal(params.audio.loaded, 1)
  // 不再回滚上一首：音频不会被重新 play
  assert.equal(params.audio.played, 0)
  assert.deepEqual(calls.buffering, [false])
  assert.deepEqual(calls.playing, [false])
  assert.deepEqual(failedTrackRef.current, { track: { key: 'bad' }, index: 4 })
  assert.match(calls.playErr[0], /播放失败.*boom/)
  // 队列里还有下一首：失败后直接前进
  assert.deepEqual(calls.next, [{ autoSkip: true }])
})

test('handlePlayFailure：队列只有一首时停在失败曲，不自动跳', async () => {
  const { params, calls } = makeHarness({ playlistRef: { current: [{ key: 'only' }] } })

  handlePlayFailure(params)
  await sleep(700)

  assert.deepEqual(calls.next, [])
  assert.deepEqual(calls.playing, [false])
})

test('handlePlayFailure：连续失败最多跳 3 首，第 4 次停下并重置计数', async () => {
  const { params, calls, autoSkipChainRef } = makeHarness({ autoSkipChainRef: { current: 3 } })

  handlePlayFailure(params)
  await sleep(700)

  assert.deepEqual(calls.next, [])
  assert.equal(autoSkipChainRef.current, 0)
})

test('handlePlayFailure：令牌失效后不写失败引用、不跳下一首', async () => {
  const { params, calls, failedTrackRef } = makeHarness({ valid: () => false })

  handlePlayFailure(params)
  await sleep(700)

  assert.equal(params.audio.removed, 1)
  assert.equal(failedTrackRef.current, null)
  assert.deepEqual(calls.playErr, [])
  assert.deepEqual(calls.next, [])
})
