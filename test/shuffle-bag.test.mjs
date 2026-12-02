import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resetShuffleBag,
  isShuffleBagCurrent,
  primeShuffleBag,
  ensureShuffleBag,
  appendShuffleBag,
  nextShuffleIndex,
  prevShuffleIndex,
  randomNextIndex,
  pushShuffleHistory,
  popShuffleHistory,
} from '../src/lib/shuffleBag.js'

const freshBag = () => ({ key: '', signature: '', order: [], pos: -1, history: [] })
const sorted = (list) => [...list].sort((a, b) => a - b)

test('resetShuffleBag 清空 key、指纹、序列、游标与历史', () => {
  const bag = { key: 'k', signature: 's', order: [2, 0], pos: 1, history: [1, 0] }
  resetShuffleBag(bag)
  assert.deepEqual(bag, { key: '', signature: '', order: [], pos: -1, history: [] })
})

test('primeShuffleBag 按队列长度重洗，并把游标对到目标下标', () => {
  const bag = freshBag()
  assert.equal(primeShuffleBag(bag, { key: 'k', signature: 's', length: 4, atIndex: 2 }), true)
  assert.equal(isShuffleBagCurrent(bag, { key: 'k', signature: 's', length: 4 }), true)
  assert.deepEqual(sorted(bag.order), [0, 1, 2, 3])
  assert.equal(bag.order[bag.pos], 2)
})

test('ensureShuffleBag 队列未变时默认保持游标，seek 才移动', () => {
  const bag = freshBag()
  assert.equal(ensureShuffleBag(bag, { key: 'k', signature: 's1', length: 3, atIndex: 1 }), true)
  const firstOrder = [...bag.order]
  const firstPos = bag.pos
  assert.equal(ensureShuffleBag(bag, { key: 'k', signature: 's1', length: 3, atIndex: 2 }), false)
  assert.deepEqual(bag.order, firstOrder)
  assert.equal(bag.pos, firstPos)

  assert.equal(ensureShuffleBag(bag, { key: 'k', signature: 's1', length: 3, atIndex: 2, seek: true }), false)
  assert.equal(bag.order[bag.pos], 2)

  assert.equal(ensureShuffleBag(bag, { key: 'k', signature: 's2', length: 3 }), true)
  assert.equal(isShuffleBagCurrent(bag, { key: 'k', signature: 's2', length: 3 }), true)
})

test('appendShuffleBag 只追加新下标并同步指纹，长度不符时拒绝', () => {
  const bag = { key: 'k', signature: 'old', order: [0, 1], pos: 0, history: [] }
  assert.equal(
    appendShuffleBag(bag, {
      oldLength: 2,
      oldSignature: 'old',
      freshCount: 2,
      nextSignature: 'new',
    }),
    true,
  )
  assert.deepEqual(sorted(bag.order), [0, 1, 2, 3])
  assert.equal(bag.signature, 'new')
  assert.equal(bag.pos, 0)

  const stale = { key: 'k', signature: 'old', order: [0], pos: 0, history: [] }
  assert.equal(appendShuffleBag(stale, { oldLength: 2, oldSignature: 'old', freshCount: 1 }), false)
  assert.deepEqual(stale.order, [0])

  const changed = { key: 'k', signature: 'other', order: [0, 1], pos: 0, history: [] }
  assert.equal(appendShuffleBag(changed, { oldLength: 2, oldSignature: 'old', freshCount: 1 }), false)
})

test('nextShuffleIndex 一轮内不重复，新一轮不会立刻重复当前曲', () => {
  const bag = { key: 'k', signature: 's', order: [0, 1, 2, 3], pos: -1, history: [] }
  const opts = { key: 'k', signature: 's', length: 4 }
  const seen = []
  let pos = -1
  for (let i = 0; i < 4; i++) {
    pos = nextShuffleIndex(bag, { ...opts, pos })
    seen.push(pos)
  }
  assert.deepEqual(seen, [0, 1, 2, 3])
  assert.equal(new Set(seen).size, 4)

  const wrapBag = { key: 'k', signature: 's', order: [0, 1, 2], pos: 2, history: [] }
  const next = nextShuffleIndex(wrapBag, { key: 'k', signature: 's', length: 3, pos: 2 })
  assert.notEqual(next, 2)
  assert.equal(wrapBag.order[wrapBag.pos], next)
})

test('prevShuffleIndex 沿袋子回退，失效时返回 null', () => {
  const bag = { key: 'k', signature: 's', order: [2, 0, 1], pos: 1, history: [] }
  assert.equal(prevShuffleIndex(bag, { key: 'k', signature: 's', length: 3 }), 2)
  assert.equal(bag.pos, 0)
  assert.equal(prevShuffleIndex(bag, { key: 'k', signature: 's', length: 3 }), 1)
  assert.equal(bag.pos, 2)
  assert.equal(prevShuffleIndex(bag, { key: 'k', signature: 'other', length: 3 }), null)
})

test('randomNextIndex 不返回当前下标', () => {
  assert.equal(
    randomNextIndex(3, 0, () => 0.5),
    1,
  )
  assert.equal(randomNextIndex(1, 0), 0)
  const next = randomNextIndex(5, 2)
  assert.notEqual(next, 2)
  assert.ok(next >= 0 && next < 5)
})

test('全局随机历史最多保留 200 步，pop 会丢弃越界值', () => {
  const bag = freshBag()
  for (let i = 0; i < 205; i++) pushShuffleHistory(bag, i)
  assert.equal(bag.history.length, 200)
  assert.equal(bag.history[0], 5)
  assert.equal(popShuffleHistory(bag, 1000), 204)

  bag.history.push(99)
  assert.equal(popShuffleHistory(bag, 3), null)
})
