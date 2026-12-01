import test from 'node:test'
import assert from 'node:assert/strict'
import playbackStore, {
  currentIndexRef,
  getPlaybackSnapshot,
  playlistRef,
  setPlaybackIndex,
  setPlaybackPlaylist,
  subscribePlayback,
} from '../src/lib/playbackStore.js'

const reset = () => {
  setPlaybackPlaylist([])
  setPlaybackIndex(-1)
}

test('playbackStore：队列与索引是唯一快照，订阅者只在值变化时收到通知', () => {
  reset()
  let calls = 0
  const unsubscribe = subscribePlayback(() => {
    calls += 1
  })

  const list = [{ key: 'local:a' }, { key: 'local:b' }]
  setPlaybackPlaylist(list)
  assert.equal(getPlaybackSnapshot().playlist, list)
  assert.equal(calls, 1)

  // 同一个数组引用不算变化，避免无意义地刷新整棵页面。
  setPlaybackPlaylist(list)
  assert.equal(calls, 1)

  setPlaybackIndex(1)
  assert.equal(getPlaybackSnapshot().currentIndex, 1)
  assert.equal(calls, 2)

  setPlaybackIndex(1)
  assert.equal(calls, 2)

  unsubscribe()
  setPlaybackIndex(0)
  assert.equal(calls, 2)
})

test('playbackStore：ref 外观读写都落到同一份状态', () => {
  reset()
  const list = [{ key: 'local:c' }]
  playlistRef.current = list
  assert.equal(getPlaybackSnapshot().playlist, list)
  assert.equal(playlistRef.current, list)

  currentIndexRef.current = 0
  assert.equal(getPlaybackSnapshot().currentIndex, 0)
  assert.equal(currentIndexRef.current, 0)
})

test('playbackStore：函数式更新拿到上一份值', () => {
  reset()
  const first = { key: 'local:d' }
  setPlaybackPlaylist([first])
  setPlaybackPlaylist((prev) => [...prev, { key: 'local:e' }])
  assert.equal(getPlaybackSnapshot().playlist.length, 2)
  assert.equal(playbackStore.getState().playlist[0], first)
  setPlaybackIndex((prev) => prev + 1)
  assert.equal(playbackStore.getState().currentIndex, 0)
})
