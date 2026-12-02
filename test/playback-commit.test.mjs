/*
 * 播放成功提交的副作用顺序：先解除缓冲/起播，再写历史、清断点、缓存与预热。
 * 这里锁住“本地不缓存、汽水不预热、交叉淡化取较长时长”三个边界。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { commitPlaybackSuccess } from '../src/lib/playbackCommit.js'

function createContext(overrides = {}) {
  const calls = { fadeOut: [], fadeIn: [], cache: [], resolve: [], history: [] }
  const audio = { volume: 0.6 }
  const context = {
    audio,
    track: { key: 'track-a', source: 'qq' },
    index: 0,
    autoplay: true,
    isLocal: false,
    cached: { url: 'https://cdn/a.mp3', quality: '320', preview: false, clipStartMs: 0 },
    requestedQuality: { qq: '128' },
    crossfadeGhost: null,
    crossfadeMs: 400,
    audioRef: { current: audio },
    bufferingRef: { current: true },
    autoSkipChainRef: { current: 3 },
    restoreSeekRef: { current: 52000 },
    fadeInMsRef: { current: 200 },
    playlistRef: {
      current: [
        { key: 'track-a', source: 'qq' },
        { key: 'track-b', source: 'netease' },
        { key: 'track-c', source: 'qishui' },
      ],
    },
    setIsBuffering: (value) => (calls.buffering = value),
    setIsPlaying: (value) => (calls.playing = value),
    setPlayErr: (value) => (calls.error = value),
    setHistory: (update) => {
      calls.history = update([{ key: 'track-a' }, { key: 'track-b' }])
    },
    startAudioFade: (target, options) => calls.fadeIn.push({ target, options }),
    cacheResolvedAudio: (...args) => calls.cache.push(args),
    resolveUrl: (...args) => {
      calls.resolve.push(args)
      return Promise.resolve({ url: 'https://cdn/b.mp3' })
    },
    ...overrides,
  }
  return { context, calls, audio }
}

test('在线曲目提交后清缓冲、写历史、缓存并预热下一首', async () => {
  const { context, calls } = createContext()
  commitPlaybackSuccess(context)
  assert.equal(context.bufferingRef.current, false)
  assert.equal(calls.buffering, false)
  assert.equal(calls.playing, true)
  assert.equal(calls.error, '')
  assert.equal(context.autoSkipChainRef.current, 0)
  assert.equal(context.restoreSeekRef.current, 0)
  assert.deepEqual(
    calls.history.map((t) => t.key),
    ['track-a', 'track-b'],
  )
  assert.equal(calls.cache.length, 1)
  assert.deepEqual(calls.cache[0].slice(0, 2), [context.track, '320'])
  assert.equal(calls.fadeIn.length, 1)
  assert.equal(calls.fadeIn[0].options.durationMs, 200)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(calls.resolve.length, 1)
  assert.equal(calls.resolve[0][0].key, 'track-b')
})

test('交叉淡化时淡入取交叉时长与普通淡入的较大值', () => {
  const { context, calls } = createContext({
    crossfadeGhost: { fadeOut: (ms) => calls.fadeOut.push(ms) },
    crossfadeMs: 600,
  })
  commitPlaybackSuccess(context)
  assert.deepEqual(calls.fadeOut, [600])
  assert.equal(calls.fadeIn[0].options.durationMs, 600)
})

test('本地曲目不缓存、不预热；汽水下一首也不预热', async () => {
  const local = createContext({ isLocal: true })
  commitPlaybackSuccess(local.context)
  assert.equal(local.calls.cache.length, 0)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(local.calls.resolve.length, 0)

  const qishuiNext = createContext({
    playlistRef: {
      current: [
        { key: 'track-a', source: 'qishui' },
        { key: 'track-c', source: 'qishui' },
      ],
    },
  })
  commitPlaybackSuccess(qishuiNext.context)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(qishuiNext.calls.resolve.length, 0)
})
