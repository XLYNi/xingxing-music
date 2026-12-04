/*
 * 播放内核测试 Harness：假 Audio、hook 渲染壳与共享曲目。
 * 从 playback-kernel.test.mjs 抽出，测试文件只保留用例。
 */
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import usePlaybackKernel from '../src/hooks/usePlaybackKernel.js'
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
export { trackA, trackB, trackC, trackD, localA, flush, waitFor, FakeAudio, createKernel }
