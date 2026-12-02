import assert from 'node:assert/strict'
import test from 'node:test'
import { startAudioFade } from '../src/lib/audioFade.js'

function makeClock() {
  let now = 1000
  let frames = []
  return {
    now: () => now,
    requestFrame(cb) {
      frames.push(cb)
      return frames.length
    },
    step(ms) {
      now += ms
      const pending = frames
      frames = []
      for (const cb of pending) cb(now)
    },
  }
}

test('startAudioFade：从 0 按帧升到目标音量，结束后清掉 RAF', () => {
  const audio = { volume: 0.8, __xxFadeRaf: 0 }
  const clock = makeClock()
  assert.equal(
    startAudioFade(audio, {
      targetVolume: 0.8,
      durationMs: 100,
      now: clock.now,
      requestFrame: clock.requestFrame,
    }),
    true,
  )
  assert.equal(audio.volume, 0)

  clock.step(50)
  assert.equal(audio.volume, 0.4)
  assert.ok(audio.__xxFadeRaf)

  clock.step(50)
  assert.equal(audio.volume, 0.8)
  assert.equal(audio.__xxFadeRaf, 0)
})

test('startAudioFade：切歌后 isCurrent 为 false，不再写音量', () => {
  const audio = { volume: 0.8, __xxFadeRaf: 0 }
  const clock = makeClock()
  startAudioFade(audio, {
    targetVolume: 0.8,
    durationMs: 100,
    isCurrent: () => false,
    now: clock.now,
    requestFrame: clock.requestFrame,
  })
  clock.step(50)
  assert.equal(audio.volume, 0)
})

test('startAudioFade：目标为 0 或时长为 0 时不启动', () => {
  const audio = { volume: 0.8, __xxFadeRaf: 0 }
  assert.equal(startAudioFade(audio, { targetVolume: 0, durationMs: 100 }), false)
  assert.equal(startAudioFade(audio, { targetVolume: 0.8, durationMs: 0 }), false)
  assert.equal(audio.volume, 0.8)
})
