import test from 'node:test'
import assert from 'node:assert/strict'

// 影子音频只依赖 Audio / requestAnimationFrame，用最小替身验证复制与淡出。
class FakeAudio {
  constructor() {
    this.src = ''
    this.currentSrc = ''
    this.currentTime = 0
    this.volume = 1
    this.muted = false
    this.playbackRate = 1
    this.paused = true
    this.readyState = 1
    this.preload = ''
    this.played = 0
    this.listeners = new Map()
  }
  addEventListener(name, fn) {
    this.listeners.set(name, fn)
  }
  play() {
    this.played += 1
    this.paused = false
    return Promise.resolve()
  }
  pause() {
    this.paused = true
  }
  removeAttribute(name) {
    if (name === 'src') this.src = ''
  }
  load() {}
}

const rafQueue = []
globalThis.Audio = FakeAudio
globalThis.requestAnimationFrame = (fn) => {
  rafQueue.push(fn)
  return rafQueue.length
}
globalThis.cancelAnimationFrame = (id) => {
  if (id > 0) rafQueue[id - 1] = null
}

const { startCrossfadeGhost, cancelCrossfade, shouldAutoCrossfade, syncCrossfadeMuted } =
  await import('../src/lib/crossfade.js')

function flushRaf(now) {
  const pending = rafQueue.splice(0, rafQueue.length)
  for (const fn of pending) if (fn) fn(now)
}

test('暂停中的音源不创建影子，避免静音状态下多一条音轨', () => {
  const source = { paused: true, currentSrc: 'https://a/1.mp3', currentTime: 3, volume: 1 }
  assert.equal(startCrossfadeGhost(source), null)
})

test('手动切歌复制旧曲进度与音量，淡出结束后释放影子', () => {
  const source = {
    paused: false,
    currentSrc: 'https://a/old.mp3',
    src: 'https://a/old.mp3',
    currentTime: 42,
    volume: 0.8,
    muted: false,
    playbackRate: 1,
  }
  const handle = startCrossfadeGhost(source)
  assert.ok(handle)
  assert.equal(handle.audio.src, 'https://a/old.mp3')
  assert.equal(handle.audio.currentTime, 42)
  assert.equal(handle.audio.volume, 0.8)
  assert.equal(handle.audio.played, 1)
  assert.equal(source.__xxCrossfadeGhost, handle)

  handle.fadeOut(1000)
  flushRaf(performance.now() + 500)
  assert.ok(handle.audio.volume < 0.8 && handle.audio.volume > 0)
  flushRaf(performance.now() + 1001)
  assert.equal(handle.audio.volume, 0)
  assert.equal(handle.disposed, true)
  assert.equal(source.__xxCrossfadeGhost, undefined)
})

test('取消交叉淡化会立即停掉并释放影子', () => {
  const source = {
    paused: false,
    currentSrc: 'https://a/old.mp3',
    currentTime: 1,
    volume: 1,
    muted: false,
    playbackRate: 1,
  }
  const handle = startCrossfadeGhost(source)
  cancelCrossfade(source)
  assert.equal(handle.disposed, true)
  assert.equal(handle.audio.paused, true)
  assert.equal(source.__xxCrossfadeGhost, undefined)
})

test('静音切换会同步到正在淡出的旧曲影子', () => {
  const source = {
    paused: false,
    currentSrc: 'https://a/old.mp3',
    currentTime: 12,
    volume: 0.6,
    muted: false,
    playbackRate: 1,
  }
  const handle = startCrossfadeGhost(source)
  syncCrossfadeMuted(source, true)
  assert.equal(handle.audio.muted, true)
  syncCrossfadeMuted(source, false)
  assert.equal(handle.audio.muted, false)
  cancelCrossfade(source)
})

test('自动交叉淡化只在剩余时长进入窗口时触发', () => {
  const base = {
    duration: 200,
    currentTime: 190,
    crossfadeMs: 4000,
    playlistLength: 10,
    currentIndex: 3,
    playMode: 'order',
  }
  assert.equal(shouldAutoCrossfade(base), false)
  assert.equal(shouldAutoCrossfade({ ...base, currentTime: 196.5 }), true)
  assert.equal(shouldAutoCrossfade({ ...base, crossfadeMs: 0 }), false)
  assert.equal(shouldAutoCrossfade({ ...base, duration: 3 }), false)
})

test('自动交叉淡化不抢单曲循环、顺序播放最后一首和单曲队列', () => {
  const base = {
    duration: 200,
    currentTime: 198,
    crossfadeMs: 4000,
    playlistLength: 10,
    currentIndex: 3,
    playMode: 'order',
  }
  assert.equal(shouldAutoCrossfade({ ...base, playMode: 'single' }), false)
  assert.equal(shouldAutoCrossfade({ ...base, currentIndex: 9 }), false)
  assert.equal(shouldAutoCrossfade({ ...base, playlistLength: 1, currentIndex: 0 }), false)
  assert.equal(shouldAutoCrossfade({ ...base, playMode: 'list', currentIndex: 9 }), true)
})
