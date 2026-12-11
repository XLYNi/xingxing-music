import test from 'node:test'
import assert from 'node:assert/strict'
import {
  uniqueTracks,
  appendUniqueTracks,
  insertUniqueAt,
  removeIndex,
  removeIndexes,
  moveItem,
  moveToSlot,
  moveManyToSlot,
  adjustSelectedIndexes,
  queuePlayNext,
} from '../src/lib/queueOps.js'

const track = (key) => ({ key: `qq|${key}`, source: 'qq', mid: key, title: key })
const A = track('a')
const B = track('b')
const C = track('c')
const D = track('d')

test('uniqueTracks 过滤空项与输入内重复，保留首次对象', () => {
  const list = [A, null, A, { title: '无 key' }, B, B]
  const out = uniqueTracks(list)
  assert.deepEqual(out, [A, B])
  assert.equal(out[0], A)
})

test('appendUniqueTracks 只追加队列里没有的歌', () => {
  const result = appendUniqueTracks([A, B], [B, C, C, D])
  assert.deepEqual(
    result.list.map((item) => item.mid),
    ['a', 'b', 'c', 'd'],
  )
  assert.deepEqual(
    result.fresh.map((item) => item.mid),
    ['c', 'd'],
  )
  assert.equal(result.list[0], A)
})

test('insertUniqueAt 已在队列时不插入，位置越界会夹紧', () => {
  const dup = insertUniqueAt([A, B], B, 0)
  assert.equal(dup.inserted, false)
  assert.equal(dup.exists, true)
  assert.deepEqual(dup.list, [A, B])

  const first = insertUniqueAt([A, B], C, -3)
  assert.equal(first.inserted, true)
  assert.equal(first.at, 0)
  assert.deepEqual(
    first.list.map((item) => item.mid),
    ['c', 'a', 'b'],
  )

  const last = insertUniqueAt([A, B], D, 99)
  assert.equal(last.at, 2)
  assert.deepEqual(
    last.list.map((item) => item.mid),
    ['a', 'b', 'd'],
  )
})

test('removeIndex / removeIndexes 按实例下标删除，非法下标不改列表', () => {
  const one = removeIndex([A, B, C], 1)
  assert.equal(one.changed, true)
  assert.equal(one.removed, B)
  assert.deepEqual(one.list, [A, C])

  assert.equal(removeIndex([A, B], -1).changed, false)
  assert.equal(removeIndex([A, B], 9).changed, false)

  const many = removeIndexes([A, B, C, D], [1, 3, 99, -1])
  assert.equal(many.changed, true)
  assert.deepEqual(many.list, [A, C])
  assert.deepEqual(many.removed, [B, D])
})

test('moveItem 移动实例并保留非法输入的原数组', () => {
  const moved = moveItem([A, B, C], 2, 0)
  assert.equal(moved.moved, true)
  assert.deepEqual(moved.list, [C, A, B])

  const same = moveItem([A, B], 1, 1)
  assert.equal(same.moved, false)
  assert.deepEqual(same.list, [A, B])
})

test('adjustSelectedIndexes 删除后前移大下标，无变化时复用原 Set', () => {
  const selected = new Set([0, 2, 4])
  const next = adjustSelectedIndexes(selected, [1, 3])
  assert.deepEqual(
    [...next].sort((a, b) => a - b),
    [0, 1, 2],
  )
  assert.notEqual(next, selected)

  const single = adjustSelectedIndexes(new Set([2]), [0])
  assert.deepEqual([...single], [1])

  const untouched = new Set([0])
  const unchanged = adjustSelectedIndexes(untouched, [2])
  assert.equal(unchanged, untouched)
  assert.deepEqual([...unchanged], [0])

  const sameRef = new Set([1])
  assert.equal(adjustSelectedIndexes(sameRef, []), sameRef)

  const removedAll = adjustSelectedIndexes(new Set([1, 3]), [1, 3])
  assert.equal(removedAll.size, 0)
})

test('queuePlayNext 把歌插到当前项之后并同步当前索引', () => {
  const noCurrent = queuePlayNext([A, B], D, -1)
  assert.equal(noCurrent.changed, true)
  assert.deepEqual(
    noCurrent.list.map((item) => item.mid),
    ['d', 'a', 'b'],
  )
  assert.equal(noCurrent.currentIndex, -1)

  const afterCurrent = queuePlayNext([A, B, C], D, 1)
  assert.deepEqual(
    afterCurrent.list.map((item) => item.mid),
    ['a', 'b', 'd', 'c'],
  )
  assert.equal(afterCurrent.currentIndex, 1)

  const moveBefore = queuePlayNext([A, B, C], A, 2)
  assert.deepEqual(
    moveBefore.list.map((item) => item.mid),
    ['b', 'c', 'a'],
  )
  assert.equal(moveBefore.currentIndex, 1)
})

test('moveToSlot 按空隙插入，松手位置和插入线一致', () => {
  // 下半区：插到第 2 行之后，摘出后空隙整体前移，最终落在 index 1
  const down = moveToSlot([A, B, C, D], 0, 2)
  assert.deepEqual(
    down.list.map((item) => item.mid),
    ['b', 'a', 'c', 'd'],
  )
  assert.equal(down.index, 1)

  // 往上拖：插到第 1 行之前
  const up = moveToSlot([A, B, C, D], 3, 1)
  assert.deepEqual(
    up.list.map((item) => item.mid),
    ['a', 'd', 'b', 'c'],
  )
  assert.equal(up.index, 1)

  // 队首/队尾两个极端空隙
  assert.deepEqual(
    moveToSlot([A, B, C], 2, 0).list.map((item) => item.mid),
    ['c', 'a', 'b'],
  )
  assert.deepEqual(
    moveToSlot([A, B, C], 0, 3).list.map((item) => item.mid),
    ['b', 'c', 'a'],
  )

  // 落回原位不算移动：插在自己前面、或插在自己后面（摘出后等价）
  assert.equal(moveToSlot([A, B, C], 1, 1).moved, false)
  assert.equal(moveToSlot([A, B, C], 1, 2).moved, false)

  // 越界直接忽略，不改列表引用
  const list = [A, B]
  const bad = moveToSlot(list, 5, 0)
  assert.equal(bad.moved, false)
  assert.equal(bad.list, list)
})

test('moveManyToSlot 整块搬多选，块内顺序不变、空出的缺口补齐', () => {
  // 相邻两首一起往下拖到 C 之后
  const down = moveManyToSlot([A, B, C, D], [0, 1], 3)
  assert.deepEqual(
    down.list.map((item) => item.mid),
    ['c', 'a', 'b', 'd'],
  )
  assert.deepEqual(down.indexes, [1, 2])
  assert.equal(down.list[1], A)
  assert.equal(down.list[2], B)

  // 不相邻的两首一起拖到队首，块内仍按原顺序
  const up = moveManyToSlot([A, B, C, D], [3, 1], 0)
  assert.deepEqual(
    up.list.map((item) => item.mid),
    ['b', 'd', 'a', 'c'],
  )
  assert.deepEqual(up.indexes, [0, 1])

  // 落点夹在多选中间时按"缺口前移"折算，等于原地不动
  assert.equal(moveManyToSlot([A, B, C, D], [1, 2], 2).moved, false)
  // 已经连着拖到原位置也不动
  assert.equal(moveManyToSlot([A, B, C, D], [1, 2], 1).moved, false)

  // 越界下标被丢弃；全部无效时原样返回
  const mixed = moveManyToSlot([A, B, C], [0, 9, -1], 3)
  assert.deepEqual(
    mixed.list.map((item) => item.mid),
    ['b', 'c', 'a'],
  )
  const none = moveManyToSlot([A, B], [5], 0)
  assert.equal(none.moved, false)
  assert.deepEqual(
    none.list.map((item) => item.mid),
    ['a', 'b'],
  )
})
