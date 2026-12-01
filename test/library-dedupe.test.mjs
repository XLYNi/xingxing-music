import test from 'node:test'
import assert from 'node:assert/strict'
import { dedupeLibrarySnapshot } from '../src/lib/libraryDedupe.js'

const track = (key, title) => ({ key, title })

test('dedupeLibrarySnapshot：曲库按 baseKey 去重，保留首次出现的对象', () => {
  const first = track('local:C:\\music\\晴天.mp3', '晴天')
  const duplicate = track('star|local:C:\\music\\晴天.mp3', '晴天')
  const result = dedupeLibrarySnapshot(
    [first, duplicate, track('local:C:\\music\\七里香.mp3', '七里香')],
    [],
    -1,
  )
  assert.deepEqual(result.library, [first, track('local:C:\\music\\七里香.mp3', '七里香')])
  assert.equal(result.libraryRemoved, 1)
  assert.equal(result.queueRemoved, 0)
})

test('dedupeLibrarySnapshot：队列去重后当前播放曲目重映射到首次出现的位置', () => {
  const a = track('local:C:\\music\\A.mp3', 'A')
  const b = track('local:C:\\music\\B.mp3', 'B')
  const bDup = track('star|local:C:\\music\\B.mp3', 'B')
  const result = dedupeLibrarySnapshot([a, b, bDup], [a, b, bDup, track('local:C:\\music\\A.mp3', 'A')], 2)
  assert.equal(result.queueRemoved, 2)
  assert.deepEqual(result.queue, [a, b])
  assert.equal(result.currentIndex, 1)
  assert.equal(result.libraryRemoved, 1)
})

test('dedupeLibrarySnapshot：没有重复时不改队列与下标', () => {
  const a = track('local:C:\\music\\A.mp3', 'A')
  const b = track('local:C:\\music\\B.mp3', 'B')
  const result = dedupeLibrarySnapshot([a, b], [b, a], 0)
  assert.deepEqual(result.library, [a, b])
  assert.deepEqual(result.queue, [b, a])
  assert.equal(result.currentIndex, 0)
  assert.equal(result.libraryRemoved, 0)
  assert.equal(result.queueRemoved, 0)
})
