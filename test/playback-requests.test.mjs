import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import usePlaybackRequests from '../src/hooks/usePlaybackRequests.js'
import { resetShuffleBag as resetShuffleBagState } from '../src/lib/shuffleBag.js'

const trackA = { key: 'qq|a', source: 'qq', mid: 'a', title: 'A' }
const trackB = { key: 'qq|b', source: 'qq', mid: 'b', title: 'B' }
const trackC = { key: 'qq|c', source: 'qq', mid: 'c', title: 'C' }

const emptyContext = () => ({ list: [], ctxId: '', id: '', random: false, bagKey: '' })
const emptyBag = () => ({ key: '', signature: '', order: [], pos: -1, history: [] })

/**
 * 只渲染 hook 的 Harness：usePlaybackRequests 全是 useCallback，没有 effect，
 * 服务端渲染足够拿到真实闭包；setPlaylist 按 playbackStore 的同步语义更新 ref。
 */
function createRequests(overrides = {}) {
  const playlist = overrides.playlist ? [...overrides.playlist] : [trackA, trackB]
  const playlistRef = { current: playlist }
  const currentIndexRef = { current: overrides.currentIndex ?? 0 }
  const audio = overrides.audio || { currentTime: 0, paused: true }
  const audioRef = { current: audio }
  const failedTrackRef = { current: overrides.failed || null }
  const playContextRef = { current: overrides.playContext || emptyContext() }
  const shuffleBag = overrides.shuffleBag || emptyBag()
  const calls = { play: [], toast: [], modes: [], playlists: [], resets: 0 }
  let playResult = overrides.playResult ?? true

  const play = (track, index, options) => {
    calls.play.push({ track, index, options })
    return Promise.resolve(playResult)
  }
  const setPlaylist = (next) => {
    const value = typeof next === 'function' ? next(playlistRef.current) : next
    if (!Array.isArray(value)) return
    playlistRef.current = value
    calls.playlists.push(value)
  }
  const setPlayMode = (mode) => {
    calls.modes.push(mode)
  }
  const setToast = (toast) => {
    calls.toast.push(toast)
  }
  const resetShuffleBag = () => {
    calls.resets += 1
    resetShuffleBagState(shuffleBag)
  }

  let api
  function Harness() {
    api = usePlaybackRequests({
      play,
      setToast,
      audioRef,
      currentIndexRef,
      failedTrackRef,
      playlistRef,
      playContextRef,
      shuffleBagRef: shuffleBag,
      resetShuffleBag,
      setPlaylist,
      setPlayMode,
    })
    return null
  }
  renderToStaticMarkup(React.createElement(Harness))
  assert.ok(api, 'usePlaybackRequests 没有在 Harness 中返回 API')

  return {
    api,
    playlistRef,
    audio,
    failedTrackRef,
    playContextRef,
    shuffleBag,
    calls,
    setPlayResult(value) {
      playResult = value
    },
  }
}

test('playAt 按当前队列下标起播', () => {
  const r = createRequests()

  r.api.playAt(1)

  assert.equal(r.calls.play.length, 1)
  assert.equal(r.calls.play[0].track.key, trackB.key)
  assert.equal(r.calls.play[0].index, 1)
})

test('playAt 越界时静默忽略', () => {
  const r = createRequests()

  r.api.playAt(9)

  assert.equal(r.calls.play.length, 0)
})

test('retryPlay 复用失败曲目的索引与进度', () => {
  const r = createRequests({ failed: { track: trackB, index: 1, time: 42 } })

  r.api.retryPlay()

  assert.equal(r.calls.play.length, 1)
  assert.equal(r.calls.play[0].track.key, trackB.key)
  assert.equal(r.calls.play[0].index, 1)
  assert.equal(r.calls.play[0].options.startAt, 42)
})

test('retryPlay 没有失败曲目时只提示，不发起播放', () => {
  const r = createRequests()

  r.api.retryPlay()

  assert.equal(r.calls.play.length, 0)
  assert.equal(r.calls.toast.length, 1)
  assert.match(r.calls.toast[0].text, /没有可重试/)
})

test('reloadCurrent 保留进度与暂停态，并按新音质重取', async () => {
  const r = createRequests({ playlist: [trackA], audio: { currentTime: 42, paused: true } })

  const ok = await r.api.reloadCurrent({ qq: 'lossless' })

  assert.equal(ok, true)
  assert.equal(r.calls.play.length, 1)
  assert.equal(r.calls.play[0].track.key, trackA.key)
  assert.equal(r.calls.play[0].index, 0)
  assert.deepEqual(r.calls.play[0].options, {
    startAt: 42,
    autoplay: false,
    preserveProgress: true,
    audioQuality: { qq: 'lossless' },
  })
})

test('reloadCurrent 只有 play 明确返回 true 才算成功', async () => {
  const r = createRequests({ playlist: [trackA] })
  r.setPlayResult(undefined)

  assert.equal(await r.api.reloadCurrent({ qq: 'high' }), false)
})

test('addAndPlay 去重追加，并播放用户请求的第一首而不是新增项', () => {
  const r = createRequests({ playlist: [trackA, trackB] })

  r.api.addAndPlay([trackB, trackC, trackC])

  assert.deepEqual(
    r.playlistRef.current.map((t) => t.key),
    [trackA.key, trackB.key, trackC.key],
  )
  assert.equal(r.calls.play[0].track.key, trackB.key)
  assert.equal(r.calls.play[0].index, 1)
  assert.equal(r.calls.resets, 1)
})

test('addAndPlay 全已存在时不改队列，只定位播放', () => {
  const r = createRequests({ playlist: [trackA, trackB] })

  r.api.addAndPlay([trackA])

  assert.equal(r.calls.playlists.length, 0)
  assert.equal(r.calls.resets, 0)
  assert.equal(r.calls.play[0].track.key, trackA.key)
  assert.equal(r.calls.play[0].index, 0)
})

test('playAll 替换队列、切回顺序模式并登记播放上下文', () => {
  const r = createRequests()

  r.api.playAll([trackA, trackB, trackC, trackB])

  assert.deepEqual(r.calls.modes, ['order'])
  assert.deepEqual(
    r.playlistRef.current.map((t) => t.key),
    [trackA.key, trackB.key, trackC.key],
  )
  assert.equal(r.playContextRef.current.list.length, 3)
  assert.equal(r.playContextRef.current.random, false)
  assert.equal(r.calls.play[0].track.key, trackA.key)
  assert.equal(r.calls.play[0].index, 0)
})

test('shuffleAll 进入随机模式，首曲在列表内随机', () => {
  const r = createRequests()
  const originalRandom = Math.random
  Math.random = () => 0.99
  try {
    r.api.shuffleAll([trackA, trackB, trackC])
  } finally {
    Math.random = originalRandom
  }

  assert.deepEqual(r.calls.modes, ['shuffle'])
  assert.equal(r.calls.play[0].index, 2)
  assert.equal(r.playContextRef.current.random, false, '全局随机不写进 ctx.random')
})

test('playFromList 替换队列时按 key 去重，并从点击曲起播', () => {
  const r = createRequests()

  r.api.playFromList([trackA, trackB, trackC, trackA], 2, {
    replaceQueue: true,
    random: true,
    bagKey: 'guess',
  })

  assert.deepEqual(
    r.playlistRef.current.map((t) => t.key),
    [trackA.key, trackB.key, trackC.key],
  )
  assert.equal(r.playContextRef.current.list.length, 3)
  assert.equal(r.playContextRef.current.bagKey, 'guess')
  assert.equal(r.shuffleBag.key, 'guess')
  assert.equal(r.shuffleBag.order.length, 3)
  assert.equal(r.calls.play[0].track.key, trackC.key)
  assert.equal(r.calls.play[0].index, 2)
})

test('playFromList 非替换入口复用已在队列中的曲目', () => {
  const r = createRequests({ playlist: [trackA, trackB] })

  r.api.playFromList([trackA, trackB, trackC], 1)

  assert.equal(r.calls.playlists.length, 0)
  assert.equal(r.calls.play[0].track.key, trackB.key)
  assert.equal(r.calls.play[0].index, 1)
})

test('playFromList 非替换入口把新曲追加到队尾', () => {
  const r = createRequests({ playlist: [trackA, trackB] })

  r.api.playFromList([trackA, trackB, trackC], 2)

  assert.deepEqual(
    r.playlistRef.current.map((t) => t.key),
    [trackA.key, trackB.key, trackC.key],
  )
  assert.equal(r.calls.play[0].track.key, trackC.key)
  assert.equal(r.calls.play[0].index, 2)
})
