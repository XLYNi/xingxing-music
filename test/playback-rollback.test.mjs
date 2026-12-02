import assert from 'node:assert/strict'
import test from 'node:test'
import { rollbackFailedPlay } from '../src/lib/playbackRollback.js'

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
    setCurrentIndex: [],
    setDuration: [],
    setCurrentTime: [],
    setIsPlaying: [],
    setPlayErr: [],
  }
  const failedTrackRef = { current: null }
  const autoSkipChainRef = { current: 0 }
  const params = {
    audio: makeAudio(),
    prevSrc: 'good://source',
    prevTime: 12,
    prevDuration: 200,
    prevPaused: false,
    prevIndex: 3,
    crossfadeGhost: null,
    bufferingRef: { current: true },
    setIsBuffering: (v) => calls.buffering.push(v),
    setCurrentIndex: (v) => calls.setCurrentIndex.push(v),
    setDuration: (v) => calls.setDuration.push(v),
    setCurrentTime: (v) => calls.setCurrentTime.push(v),
    setIsPlaying: (v) => calls.setIsPlaying.push(v),
    valid: () => true,
    cancelAudioFade: () => {},
    failedTrackRef,
    track: { key: 'bad' },
    index: 4,
    lastErr: new Error('boom'),
    setPlayErr: (v) => calls.setPlayErr.push(v),
    autoSkipFailedRef: { current: false },
    autoSkipChainRef,
    playlistRef: { current: [{ key: 'a' }, { key: 'b' }] },
    nextTrackRef: { current: null },
    ...overrides,
  }
  return { params, calls, failedTrackRef, autoSkipChainRef }
}

test('rollbackFailedPlay：恢复旧音源、进度、索引与错误引用', async () => {
  const { params, calls, failedTrackRef } = makeHarness()

  await rollbackFailedPlay(params)

  assert.equal(params.audio.src, 'good://source')
  assert.equal(params.audio.currentTime, 12)
  assert.equal(params.audio.played, 1)
  assert.deepEqual(calls.setCurrentIndex, [3])
  assert.deepEqual(calls.setDuration, [200])
  assert.deepEqual(calls.setCurrentTime, [12])
  assert.deepEqual(calls.setIsPlaying, [false, true])
  assert.deepEqual(calls.buffering, [false])
  assert.deepEqual(failedTrackRef.current, { track: { key: 'bad' }, index: 4 })
  assert.match(calls.setPlayErr[0], /播放失败.*boom/)
})

test('rollbackFailedPlay：没有旧音源时撤掉失败源', async () => {
  const { params, calls } = makeHarness({ prevSrc: '', prevTime: 0, prevPaused: true })

  await rollbackFailedPlay(params)

  assert.equal(params.audio.removed, 1)
  assert.equal(params.audio.loaded, 1)
  assert.equal(params.audio.played, 0)
  assert.deepEqual(calls.setCurrentIndex, [3])
  assert.deepEqual(calls.setCurrentTime, [0])
  assert.deepEqual(calls.setIsPlaying, [false])
})

test('rollbackFailedPlay：旧歌原本暂停时回滚后不自动播放', async () => {
  const { params } = makeHarness({ prevPaused: true })

  await rollbackFailedPlay(params)

  assert.equal(params.audio.played, 0)
})

test('rollbackFailedPlay：令牌失效后不再写状态', async () => {
  const { params, calls, failedTrackRef } = makeHarness({ valid: () => false })

  await rollbackFailedPlay(params)

  assert.equal(params.audio.src, 'good://source')
  assert.deepEqual(calls.setCurrentIndex, [])
  assert.deepEqual(calls.setCurrentTime, [])
  assert.deepEqual(calls.setPlayErr, [])
  assert.equal(failedTrackRef.current, null)
})
