import test from 'node:test'
import assert from 'node:assert/strict'
import { saveRetryDelay } from '../src/hooks/usePlaybackRestore.js'
import { snapshotFingerprint } from '../src/lib/playbackSnapshot.js'

function snapshot(overrides = {}) {
  return {
    playlist: [{ key: 'a' }, { key: 'b' }],
    currentIndex: 0,
    currentTime: 0,
    volume: 1,
    muted: false,
    playMode: 'loop',
    playbackRate: 1,
    lyricOffset: 0,
    playContext: { ctxId: 'ctx', id: 'list', random: false, bagKey: '' },
    shuffleBag: { key: 'bag', order: [0, 1], pos: 0 },
    ...overrides,
  }
}

test('续播退避：5s 起步、指数增长、60s 封顶', () => {
  assert.equal(saveRetryDelay(0), 5000)
  assert.equal(saveRetryDelay(1), 5000)
  assert.equal(saveRetryDelay(2), 10000)
  assert.equal(saveRetryDelay(3), 20000)
  assert.equal(saveRetryDelay(10), 60000)
})

test('续播指纹：内容不变时稳定，队列顺序/音量/洗牌袋变化时改变', () => {
  const base = snapshot()
  assert.equal(snapshotFingerprint(base), snapshotFingerprint(snapshot()))
  assert.notEqual(
    snapshotFingerprint(base),
    snapshotFingerprint(snapshot({ playlist: [{ key: 'b' }, { key: 'a' }] })),
  )
  assert.notEqual(snapshotFingerprint(base), snapshotFingerprint(snapshot({ volume: 0.5 })))
  assert.notEqual(
    snapshotFingerprint(base),
    snapshotFingerprint(snapshot({ shuffleBag: { key: 'bag', order: [1, 0], pos: 0 } })),
  )
})

test('续播指纹：播放进度按 10 秒粒度归一', () => {
  assert.equal(
    snapshotFingerprint(snapshot({ currentTime: 0 })),
    snapshotFingerprint(snapshot({ currentTime: 4 })),
  )
  assert.notEqual(
    snapshotFingerprint(snapshot({ currentTime: 4 })),
    snapshotFingerprint(snapshot({ currentTime: 10 })),
  )
})
