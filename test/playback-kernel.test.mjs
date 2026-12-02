import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import usePlaybackKernel from '../src/hooks/usePlaybackKernel.js'
import { queueSignature } from '../src/lib/trackUtils.js'

const trackA = { key: 'qq|a', source: 'qq', mid: 'a', title: 'A', artist: '歌手' }
const trackB = { key: 'qq|b', source: 'qq', mid: 'b', title: 'B', artist: '歌手' }
const trackC = { key: 'qq|c', source: 'qq', mid: 'c', title: 'C', artist: '歌手' }
const trackD = { key: 'qq|d', source: 'qq', mid: 'd', title: 'D', artist: '歌手' }
const localA = {
  key: 'local|C:\\Music\\A.flac',
  source: 'local',
  path: 'C:\\Music\\A.flac',
  title: '本地 A',
  artist: '歌手',
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

async function waitFor(predicate, timeout = 1500) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error('等待状态超时')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/**
 * 最小可用的 Audio 替身：只实现播放内核会碰到的属性、事件和 play 生命周期。
 * play() 默认在微任务里派发 canplay；测试可以通过 playImpl 改写为 error 或拒绝。
 */
class FakeAudio {
  constructor() {
    this.src = ''
    this.currentTime = 0
    this.duration = 180
    this.paused = true
    this.readyState = 4
    this.volume = 1
    this.listeners = new Map()
    this.playCalls = 0
    this.pauseCalls = 0
    this.loadCalls = 0
    this.playImpl = null
    this.emitOnPlay = 'canplay'
  }

  addEventListener(type, fn, options) {
    const once = typeof options === 'boolean' ? options : Boolean(options?.once)
    const list = this.listeners.get(type) || []
    list.push({ fn, once })
    this.listeners.set(type, list)
  }

  removeEventListener(type, fn) {
    const list = this.listeners.get(type)
    if (!list) return
    this.listeners.set(
      type,
      list.filter((entry) => entry.fn !== fn),
    )
  }

  emit(type) {
    const list = this.listeners.get(type) || []
    for (const entry of [...list]) {
      if (entry.once) this.removeEventListener(type, entry.fn)
      entry.fn()
    }
  }

  play() {
    this.playCalls += 1
    if (this.playImpl) return this.playImpl(this)
    this.paused = false
    if (this.emitOnPlay) queueMicrotask(() => this.emit(this.emitOnPlay))
    return Promise.resolve()
  }

  pause() {
    this.pauseCalls += 1
    this.paused = true
  }

  removeAttribute(name) {
    if (name === 'src') {
      this.src = ''
      this.readyState = 0
    }
  }

  load() {
    this.loadCalls += 1
    this.readyState = 0
  }
}

/**
 * 渲染一个只调用 hook 的 Harness，拿到真实的 useCallback 闭包和 ref 生命周期。
 * 不引入 jsdom / react-test-renderer：这个 hook 没有 effect，服务端渲染足够。
 */
function createKernel(overrides = {}) {
  const playlist = overrides.playlist ? [...overrides.playlist] : [trackA, trackB]
  const playlistRef = { current: playlist }
  const currentIndexRef = { current: overrides.currentIndex ?? 0 }
  const audio = overrides.audio || new FakeAudio()
  if (!audio.readyState) audio.readyState = 4
  const historyRef = { current: [] }
  const playTokenRef = { current: 0 }
  const bufferingRef = { current: false }
  const failedTrackRef = { current: null }
  const restoreSeekRef = { current: 0 }
  const playContextRef = {
    current: overrides.playContext ?? { list: [...playlist], ctxId: '', id: '', random: false, bagKey: '' },
  }
  const shuffleBagRef = { current: overrides.shuffleBag ?? { key: '', order: [], pos: -1, history: [] } }
  const queueSelectedRef = { current: new Set() }
  const playModeRef = { current: overrides.playMode ?? 'order' }
  const calls = { resolve: [], invalidate: [], history: [], nextTrack: [], teardownEq: 0 }
  const ui = { playing: false, buffering: false, err: '', time: 0, duration: 0 }

  const resolveUrl = async (track, quality, attempt) => {
    calls.resolve.push({ track, quality, attempt })
    if (overrides.resolveUrl) return overrides.resolveUrl(track, quality, attempt)
    return { url: `https://cdn.test/${attempt}.mp3` }
  }

  const invalidateResolvedUrl = (track) => {
    calls.invalidate.push(track)
  }

  const setPlaylist = (next) => {
    const value = typeof next === 'function' ? next(playlistRef.current) : next
    if (Array.isArray(value)) playlistRef.current = value
  }
  const setCurrentIndex = (next) => {
    const value = typeof next === 'function' ? next(currentIndexRef.current) : next
    currentIndexRef.current = value
  }
  const setHistory = (next) => {
    historyRef.current = typeof next === 'function' ? next(historyRef.current) : next
    calls.history.push(historyRef.current)
  }
  const setQueueSelected = (next) => {
    queueSelectedRef.current = typeof next === 'function' ? next(queueSelectedRef.current) : next
  }
  const setPlayMode = (next) => {
    playModeRef.current = typeof next === 'function' ? next(playModeRef.current) : next
  }

  const props = {
    confirm: async () => overrides.confirmResult ?? true,
    resolveUrl,
    invalidateResolvedUrl,
    audioRef: { current: audio },
    playlistRef,
    currentIndexRef,
    playTokenRef,
    bufferingRef,
    failedTrackRef,
    restoreSeekRef,
    playContextRef,
    shuffleBagRef: shuffleBagRef.current,
    audioGraphRef: { current: overrides.audioGraph ?? false },
    teardownEqRef: { current: () => (calls.teardownEq += 1) },
    audioQualityRef: { current: overrides.audioQuality ?? {} },
    autoSkipFailedRef: { current: overrides.autoSkipFailed ?? false },
    fadeInMsRef: { current: overrides.fadeInMs ?? 0 },
    nextTrackRef: { current: overrides.nextTrack ?? ((options) => calls.nextTrack.push(options)) },
    shuffle: overrides.shuffle ?? false,
    playMode: overrides.playMode ?? 'order',
    setPlayMode,
    setPlaylist,
    setCurrentIndex,
    setQueueSelected,
    setQueueSelectMode: () => {},
    historyRef,
    setHistory,
    setIsPlaying: (next) => {
      ui.playing = typeof next === 'function' ? next(ui.playing) : next
    },
    setIsBuffering: (next) => {
      ui.buffering = typeof next === 'function' ? next(ui.buffering) : next
    },
    setPlayErr: (next) => {
      ui.err = next
    },
    setCurrentTime: (next) => {
      ui.time = typeof next === 'function' ? next(ui.time) : next
    },
    setDuration: (next) => {
      ui.duration = typeof next === 'function' ? next(ui.duration) : next
    },
    moveTrackInPlaylist: () => {},
    queueSelectedRef,
  }

  let api
  function Harness() {
    api = usePlaybackKernel(props)
    return null
  }
  renderToStaticMarkup(React.createElement(Harness))
  assert.ok(api, 'usePlaybackKernel 没有在 Harness 中返回 API')

  return {
    api,
    audio,
    playlistRef,
    currentIndexRef,
    historyRef,
    playTokenRef,
    bufferingRef,
    failedTrackRef,
    restoreSeekRef,
    playContextRef,
    queueSelectedRef,
    playModeRef,
    shuffleBagRef,
    ui,
    calls,
  }
}

test('播放成功：canplay 后提交播放态、索引与历史', async () => {
  const k = createKernel({ playlist: [trackA] })

  const ok = await k.api.play(trackA, 0)

  assert.equal(ok, true)
  assert.equal(k.audio.src, 'https://cdn.test/0.mp3')
  assert.equal(k.audio.playCalls, 1)
  assert.equal(k.currentIndexRef.current, 0)
  assert.equal(k.ui.playing, true)
  assert.equal(k.ui.buffering, false)
  assert.equal(k.ui.err, '')
  assert.equal(k.historyRef.current.length, 1)
  assert.equal(k.historyRef.current[0].key, trackA.key)
  assert.equal(k.playTokenRef.current, 1)
  assert.equal(k.failedTrackRef.current, null)
})

test('业务性无源错误不重试，源、索引、进度和播放态完整回滚', async () => {
  const audio = new FakeAudio()
  audio.src = 'old-source'
  audio.currentTime = 12
  audio.duration = 180
  audio.paused = false
  audio.emitOnPlay = null

  const k = createKernel({
    playlist: [trackA, trackB],
    currentIndex: 0,
    audio,
    resolveUrl: async () => {
      throw new Error('暂无可播放音源')
    },
  })

  const ok = await k.api.play(trackB, 1)

  assert.equal(ok, undefined)
  assert.equal(k.calls.resolve.length, 1, '业务性错误不应该继续重试')
  assert.equal(k.calls.invalidate.length, 0, '业务性错误不应该清缓存')
  assert.equal(k.audio.src, 'old-source')
  assert.equal(k.audio.currentTime, 12)
  assert.equal(k.currentIndexRef.current, 0)
  assert.equal(k.failedTrackRef.current.track.key, trackB.key)
  assert.match(k.ui.err, /暂无可播放音源/)
  assert.equal(k.ui.buffering, false)
  assert.equal(k.historyRef.current.length, 0)
})

test('可重试错误会重新取流，第二次成功后清空错误', async () => {
  let calls = 0
  const k = createKernel({
    playlist: [trackA],
    resolveUrl: async () => {
      calls += 1
      if (calls === 1) throw new Error('MEDIA_ERR_SRC_NOT_SUPPORTED')
      return { url: 'https://cdn.test/retry.mp3' }
    },
  })

  const ok = await k.api.play(trackA, 0)

  assert.equal(ok, true)
  assert.equal(k.calls.resolve.length, 2)
  assert.equal(k.calls.resolve[0].attempt, 0)
  assert.equal(k.calls.resolve[1].attempt, 1)
  assert.equal(k.calls.invalidate.length, 1, '在线源重试前应清掉旧解析缓存')
  assert.equal(k.audio.src, 'https://cdn.test/retry.mp3')
  assert.equal(k.ui.err, '')
  assert.equal(k.historyRef.current.length, 1)
  assert.equal(k.historyRef.current[0].key, trackA.key)
})

test('旧播放令牌失效后，迟到的解析结果不能覆盖新曲', async () => {
  let releaseFirst
  const first = new Promise((resolve) => {
    releaseFirst = resolve
  })

  const k = createKernel({
    playlist: [trackA, trackB],
    resolveUrl: (track) =>
      track.key === trackA.key ? first : Promise.resolve({ url: 'https://cdn.test/b.mp3' }),
  })

  const playA = k.api.play(trackA, 0)
  await flush()
  const playB = k.api.play(trackB, 1)
  const okB = await playB

  releaseFirst({ url: 'https://cdn.test/a.mp3' })
  const okA = await playA

  assert.equal(okB, true)
  assert.equal(okA, undefined, '失效令牌应静默退出')
  assert.equal(k.playTokenRef.current, 2)
  assert.equal(k.currentIndexRef.current, 1)
  assert.equal(k.audio.src, 'https://cdn.test/b.mp3')
  assert.equal(k.historyRef.current.length, 1)
  assert.equal(k.historyRef.current[0].key, trackB.key)
  assert.equal(k.ui.playing, true)
  assert.equal(k.ui.buffering, false)
})

test('旧令牌退出时不能收走新起播的缓冲态', async () => {
  let releaseA
  let releaseB
  const first = new Promise((resolve) => {
    releaseA = resolve
  })
  const second = new Promise((resolve) => {
    releaseB = resolve
  })

  const k = createKernel({
    playlist: [trackA, trackB],
    resolveUrl: (track) => (track.key === trackA.key ? first : second),
  })

  const playA = k.api.play(trackA, 0)
  await flush()
  const playB = k.api.play(trackB, 1)
  await flush()
  assert.equal(k.ui.buffering, true)

  releaseA({ url: 'https://cdn.test/a.mp3' })
  const okA = await playA
  assert.equal(okA, undefined)
  assert.equal(k.ui.buffering, true, '旧令牌不能把新起播的缓冲态收走')

  releaseB({ url: 'https://cdn.test/b.mp3' })
  const okB = await playB
  assert.equal(okB, true)
  assert.equal(k.ui.buffering, false)
  assert.equal(k.currentIndexRef.current, 1)
})

test('play() 被拒绝时会重试，终态失败回滚旧音源与旧进度', async () => {
  const audio = new FakeAudio()
  audio.src = 'old-source'
  audio.currentTime = 7
  audio.paused = false
  audio.readyState = 4

  let plays = 0
  audio.playImpl = () => {
    plays += 1
    audio.paused = false
    if (plays <= 2) return Promise.reject(new Error('NotAllowedError'))
    queueMicrotask(() => audio.emit('canplay'))
    return Promise.resolve()
  }

  const k = createKernel({
    playlist: [localA],
    audio,
    resolveUrl: async () => ({ url: 'https://cdn.test/local.flac' }),
  })

  const ok = await k.api.play(localA, 0)

  assert.equal(ok, undefined)
  assert.equal(k.calls.resolve.length, 1, '本地曲重试复用首次解析结果')
  assert.equal(k.audio.playCalls, 3, '两次起播失败 + 一次回滚后恢复旧曲')
  assert.equal(k.audio.src, 'old-source')
  assert.equal(k.audio.currentTime, 7)
  assert.equal(k.currentIndexRef.current, 0)
  assert.match(k.ui.err, /NotAllowedError/)
  assert.equal(k.ui.buffering, false)
  assert.equal(k.historyRef.current.length, 0)
})

test('canplay 之前的媒体 error 事件会走重试并最终回滚', async () => {
  const audio = new FakeAudio()
  audio.src = 'old-source'
  audio.currentTime = 3
  audio.paused = false
  audio.readyState = 4

  let plays = 0
  audio.playImpl = () => {
    plays += 1
    audio.paused = false
    queueMicrotask(() => audio.emit(plays <= 2 ? 'error' : 'canplay'))
    return Promise.resolve()
  }
  audio.emitOnPlay = null

  const k = createKernel({
    playlist: [localA],
    audio,
    resolveUrl: async () => ({ url: 'https://cdn.test/error.flac' }),
  })

  const ok = await k.api.play(localA, 0)

  assert.equal(ok, undefined)
  assert.equal(k.calls.resolve.length, 1, '本地曲重试复用首次解析结果')
  assert.equal(k.audio.playCalls, 3)
  assert.equal(k.audio.src, 'old-source')
  assert.match(k.ui.err, /音频解码失败/)
  assert.equal(k.historyRef.current.length, 0)
})

test('自动跳过最多连续触发三次，第四次失败会熔断', async (t) => {
  t.after(() => mock.timers.reset())
  mock.timers.enable({ apis: ['setTimeout'] })

  const k = createKernel({
    playlist: [localA, trackB],
    autoSkipFailed: true,
    resolveUrl: async () => {
      throw new Error('暂无可播放音源')
    },
  })

  for (let i = 0; i < 3; i += 1) await k.api.play(localA, 0)
  mock.timers.tick(600)
  await flush()
  assert.equal(k.calls.nextTrack.length, 1, '第三次失败后应触发一次自动跳过')

  await k.api.play(localA, 0)
  mock.timers.tick(600)
  await flush()
  assert.equal(k.calls.nextTrack.length, 1, '连续三次后应熔断，不再跳过')
})

test('reloadCurrent 保留进度与暂停态，并换用新音质取流', async () => {
  const audio = new FakeAudio()
  audio.src = 'old-source'
  audio.currentTime = 42
  audio.paused = true
  audio.duration = 180

  const k = createKernel({
    playlist: [trackA],
    audio,
    resolveUrl: async () => ({ url: 'https://cdn.test/high.mp3' }),
  })

  const ok = await k.api.reloadCurrent({ qq: 'lossless' })

  assert.equal(ok, true)
  assert.equal(k.calls.resolve[0].quality.qq, 'lossless')
  assert.equal(k.audio.src, 'https://cdn.test/high.mp3')
  assert.equal(k.audio.currentTime, 42)
  assert.equal(k.audio.playCalls, 0, '原本暂停时不应自动播放')
  assert.equal(k.ui.time, 42)
  assert.equal(k.ui.playing, false)
  assert.equal(k.currentIndexRef.current, 0)
})

test('confirmRemoveFromQueue 只有确认后才从队列移除', async () => {
  const cancelled = createKernel({
    playlist: [trackA, trackB],
    currentIndex: 0,
    confirmResult: false,
  })
  await cancelled.api.confirmRemoveFromQueue(0)
  assert.equal(cancelled.playlistRef.current.length, 2)

  const confirmed = createKernel({
    playlist: [trackA, trackB],
    currentIndex: 0,
    confirmResult: true,
  })
  await confirmed.api.confirmRemoveFromQueue(0)
  assert.equal(confirmed.playlistRef.current.length, 1)
  assert.equal(confirmed.playlistRef.current[0].key, trackB.key)
})

test('删除当前曲：作废令牌、清缓冲、卸掉音源并回退索引', () => {
  const audio = new FakeAudio()
  audio.src = 'playing-source'
  audio.paused = false

  const k = createKernel({
    playlist: [trackA, trackB],
    currentIndex: 0,
    audio,
    playContext: { list: [trackA, trackB], ctxId: '', id: '', random: false, bagKey: '' },
  })
  k.bufferingRef.current = true
  k.ui.buffering = true

  k.api.removeFromQueue(0)

  assert.equal(k.playlistRef.current.length, 1)
  assert.equal(k.playlistRef.current[0].key, trackB.key)
  assert.equal(k.playContextRef.current.list.length, 1)
  assert.equal(k.currentIndexRef.current, -1)
  assert.equal(k.playTokenRef.current, 1)
  assert.equal(k.audio.src, '')
  assert.equal(k.audio.loadCalls, 1)
  assert.equal(k.ui.buffering, false)
  assert.equal(k.ui.playing, false)
  assert.equal(k.ui.err, '')
})

test('removeFromQueue 把选择集里更大的实例下标前移', () => {
  const k = createKernel({ playlist: [trackA, trackB, trackC], currentIndex: 0 })
  k.queueSelectedRef.current = new Set([0, 1, 2])

  k.api.removeFromQueue(1)

  assert.deepEqual(
    [...k.queueSelectedRef.current].sort((a, b) => a - b),
    [0, 1],
  )
  assert.equal(k.playlistRef.current.length, 2)
})

test('enqueueTracks 追加洗牌袋时同步队列指纹', () => {
  const k = createKernel({
    playlist: [trackA, trackB],
    currentIndex: 0,
    shuffleBag: {
      key: 'guess',
      signature: queueSignature([trackA, trackB]),
      order: [0, 1],
      pos: 0,
      history: [],
    },
  })

  assert.equal(k.api.enqueueTracks([trackC]), 1)
  assert.equal(k.shuffleBagRef.current.signature, queueSignature([trackA, trackB, trackC]))
  assert.deepEqual(
    k.shuffleBagRef.current.order.sort((a, b) => a - b),
    [0, 1, 2],
  )
})

test('togglePlay 在空 src 时从断点续播', async () => {
  const audio = new FakeAudio()
  audio.src = ''
  audio.paused = true

  const k = createKernel({
    playlist: [trackA],
    currentIndex: 0,
    audio,
    resolveUrl: async () => ({ url: 'https://cdn.test/restore.mp3' }),
  })
  k.restoreSeekRef.current = 33

  k.api.togglePlay()
  await waitFor(() => k.ui.playing === true)

  assert.equal(k.audio.src, 'https://cdn.test/restore.mp3')
  assert.equal(k.audio.currentTime, 33)
  assert.equal(k.ui.time, 33)
  assert.equal(k.ui.buffering, false)
})

test('nextTrack 在猜你想听上下文沿洗牌袋前进，不连续重复', async () => {
  const list = [trackA, trackB, trackC, trackD]
  const k = createKernel({
    playlist: list,
    currentIndex: 0,
    playContext: { list, ctxId: 'guess', id: '', random: true, bagKey: 'guess' },
  })

  const seen = [0]
  for (let i = 0; i < 3; i += 1) {
    const before = k.currentIndexRef.current
    k.api.nextTrack()
    await waitFor(() => k.currentIndexRef.current !== before)
    seen.push(k.currentIndexRef.current)
  }

  for (let i = 1; i < seen.length; i += 1) assert.notEqual(seen[i], seen[i - 1])
  assert.equal(k.shuffleBagRef.current.key, 'guess')
  assert.equal(k.shuffleBagRef.current.order.length, 4)
})

test('prevTrack 在全局随机下沿历史回退', async () => {
  const list = [trackA, trackB, trackC, trackD]
  const k = createKernel({
    playlist: list,
    currentIndex: 2,
    shuffle: true,
    playContext: { list, ctxId: '', id: '', random: false, bagKey: '' },
    shuffleBag: { key: '', signature: '', order: [], pos: -1, history: [0, 1] },
  })

  k.api.prevTrack()
  await waitFor(() => k.currentIndexRef.current === 1)

  assert.equal(k.currentIndexRef.current, 1)
  assert.deepEqual(k.shuffleBagRef.current.history, [0])
})
