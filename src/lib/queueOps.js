/*
 * 队列纯操作：只做不可变的列表增删/移动与下标重映射，不碰 React、audio 或 IPC。
 *
 * 播放内核、App 编排和队列页共用这一层，保证“重复 key 的实例下标”语义一致：
 * - 队列允许同一首歌出现多次，删除/选择永远按实例下标，不按 key 批量误伤；
 * - 入队/插队按 baseKey 去重，但保留调用方传入的对象引用；
 * - 当前索引的重定位仍由调用方决定（当前曲被删要停播，而不是简单挪到邻项）。
 */

import { baseKey } from './trackUtils.js'

/** @template {{ key?: string }} T @param {T} track */
const keyOf = (track) => baseKey(track?.key)

/** @template {{ key?: string }} T @param {T[] | null | undefined} input @returns {T[]} */
export function uniqueTracks(input) {
  const list = Array.isArray(input) ? input : []
  /** @type {Set<string>} */
  const seen = new Set()
  /** @type {T[]} */
  const out = []
  for (const track of list) {
    if (!track?.key) continue
    const key = keyOf(track)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(track)
  }
  return out
}

// 追加去重：输入自身重复与队列已存在都要过滤，返回新增项供调用方更新洗牌袋。
/** @template {{ key?: string }} T @param {T[] | null | undefined} list @param {T[] | null | undefined} tracks @returns {{ list: T[], fresh: T[] }} */
export function appendUniqueTracks(list, tracks) {
  const current = Array.isArray(list) ? list : []
  const existing = new Set(current.map(keyOf))
  /** @type {T[]} */
  const fresh = []
  for (const track of uniqueTracks(tracks)) {
    const key = keyOf(track)
    if (existing.has(key)) continue
    existing.add(key)
    fresh.push(track)
  }
  return { list: [...current, ...fresh], fresh }
}

// 插到指定位置；已在队列时不重复插入，也不移动原位置（跨列表拖拽的既有语义）。
/** @template {{ key?: string }} T @param {T[] | null | undefined} list @param {T} track @param {number} at */
export function insertUniqueAt(list, track, at) {
  const current = Array.isArray(list) ? list : []
  const key = keyOf(track)
  if (!key) return { list: current, inserted: false, exists: false, at: -1 }
  if (current.some((item) => keyOf(item) === key)) {
    return { list: current, inserted: false, exists: true, at: -1 }
  }
  const fallback = current.length
  const raw = Number.isInteger(at) ? at : fallback
  const index = Math.max(0, Math.min(raw, current.length))
  const next = [...current]
  next.splice(index, 0, track)
  return { list: next, inserted: true, exists: false, at: index }
}

/** @template T @param {T[] | null | undefined} list @param {number} index */
export function removeIndex(list, index) {
  const current = Array.isArray(list) ? list : []
  if (!Number.isInteger(index) || index < 0 || index >= current.length) {
    return { list: current, removed: /** @type {T | null} */ (null), changed: false }
  }
  return {
    list: current.filter((_, i) => i !== index),
    removed: current[index],
    changed: true,
  }
}

/** @template T @param {T[] | null | undefined} list @param {unknown[] | null | undefined} indexes */
export function removeIndexes(list, indexes) {
  const current = Array.isArray(list) ? list : []
  const del = new Set(
    (Array.isArray(indexes) ? indexes : [])
      .map((index) => Number(index))
      .filter((index) => Number.isInteger(index) && index >= 0 && index < current.length),
  )
  if (!del.size) return { list: current, removed: /** @type {T[]} */ ([]), changed: false }
  return {
    list: current.filter((_, i) => !del.has(i)),
    removed: current.filter((_, i) => del.has(i)),
    changed: true,
  }
}

/** @template T @param {T[] | null | undefined} list @param {number} from @param {number} to */
export function moveItem(list, from, to) {
  const current = Array.isArray(list) ? list : []
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= current.length ||
    to >= current.length
  ) {
    return { list: current, moved: false }
  }
  const next = [...current]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return { list: next, moved: true }
}

/**
 * 按"空隙"移动：把 from 插到第 insertAt 个空位（0 = 队首，length = 队尾）。
 *
 * 与 moveItem 的区别在语义：moveItem 是"摘出来再顶掉该下标"，拖到某一行会让该行整体后移一格，
 * 和用户看到的插入线对不上。拖动排序必须走这里——上半区给 insertAt=idx，下半区给 idx+1，
 * 松手落点和那条线永远一致。
 *
 * @template T
 * @param {T[] | null | undefined} list
 * @param {number} from
 * @param {number} insertAt
 * @returns {{ list: T[], moved: boolean, index: number }}
 */
export function moveToSlot(list, from, insertAt) {
  const current = Array.isArray(list) ? list : []
  const len = current.length
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(insertAt) ||
    from < 0 ||
    from >= len ||
    insertAt < 0 ||
    insertAt > len
  ) {
    return { list: current, moved: false, index: from }
  }
  // 摘下 from 之后，它后面的空隙整体前移一格，所以插在它后方要减 1
  const dest = insertAt > from ? insertAt - 1 : insertAt
  if (dest === from) return { list: current, moved: false, index: from }
  const next = [...current]
  const [item] = next.splice(from, 1)
  next.splice(dest, 0, item)
  return { list: next, moved: true, index: dest }
}

/**
 * 批量版 moveToSlot：把若干实例下标整块插到第 insertAt 个空位，块内顺序保持不变。
 *
 * 多选拖拽必须整批搬：逐首调用 moveToSlot 会让后面的下标全部错位，块内相对顺序也会乱。
 *
 * @template T
 * @param {T[] | null | undefined} list
 * @param {unknown[] | null | undefined} fromIndexes
 * @param {number} insertAt
 * @returns {{ list: T[], moved: boolean, indexes: number[] }}
 */
export function moveManyToSlot(list, fromIndexes, insertAt) {
  const current = Array.isArray(list) ? list : []
  const len = current.length
  const picked = [
    ...new Set(
      (Array.isArray(fromIndexes) ? fromIndexes : [])
        .map((index) => Number(index))
        .filter((index) => Number.isInteger(index) && index >= 0 && index < len),
    ),
  ].sort((a, b) => a - b)
  if (!picked.length || !Number.isInteger(insertAt) || insertAt < 0 || insertAt > len) {
    return { list: current, moved: false, indexes: picked }
  }
  const taken = new Set(picked)
  const moved = picked.map((index) => current[index])
  const rest = current.filter((_, i) => !taken.has(i))
  // 缺口按"已被搬走且原本在落点之前"的数量前移
  const dest = insertAt - picked.filter((index) => index < insertAt).length
  const next = [...rest.slice(0, dest), ...moved, ...rest.slice(dest)]
  const unchanged = next.length === current.length && next.every((item, i) => item === current[i])
  if (unchanged) return { list: current, moved: false, indexes: picked }
  return { list: next, moved: true, indexes: moved.map((_, k) => dest + k) }
}

// 删除若干实例下标后，把选择集里更大的下标整体前移；无效下标直接丢弃。
// 返回原 Set 表示没有变化，方便 React setState 直接复用旧引用。
/** @param {Set<number>} selected @param {unknown[] | null | undefined} removedIndexes @returns {Set<number>} */
export function adjustSelectedIndexes(selected, removedIndexes) {
  if (!(selected instanceof Set) || !selected.size) return selected
  const rawList = Array.isArray(removedIndexes) ? removedIndexes : []
  const removed = [
    ...new Set(
      rawList.map((index) => Number(index)).filter((index) => Number.isInteger(index) && index >= 0),
    ),
  ].sort((a, b) => a - b)
  if (!removed.length) return selected
  /** @type {Set<number>} */
  const next = new Set()
  let changed = false
  for (const raw of selected) {
    const index = Number(raw)
    if (!Number.isInteger(index) || index < 0) {
      changed = true
      continue
    }
    if (removed.includes(index)) {
      changed = true
      continue
    }
    let before = 0
    for (const at of removed) {
      if (at < index) before += 1
      else break
    }
    const shifted = index - before
    if (shifted !== index) changed = true
    next.add(shifted)
  }
  return changed ? next : selected
}

// 「下一首播放」：已在队列则移到当前项之后；不在则插到当前项之后（无当前项则队首）。
// 返回新的当前索引：被移动项在当前项之前时，原当前项会前移一位。
/** @template {{ key?: string }} T @param {T[] | null | undefined} list @param {T} track @param {number} currentIndex */
export function queuePlayNext(list, track, currentIndex) {
  const current = Array.isArray(list) ? list : []
  const key = keyOf(track)
  if (!key) return { list: current, currentIndex, changed: false }
  const cur = Number.isInteger(currentIndex) ? currentIndex : -1
  const dup = current.findIndex((item) => keyOf(item) === key)
  let next
  let nextCurrent = cur
  if (dup >= 0) {
    next = current.filter((_, i) => i !== dup)
    let insertAt = cur >= 0 ? (dup < cur ? cur : cur + 1) : next.length
    if (dup === cur) insertAt = cur
    next.splice(Math.min(insertAt, next.length), 0, track)
    if (cur >= 0 && dup < cur) nextCurrent = cur - 1
  } else {
    next = [...current]
    const at = cur >= 0 ? cur + 1 : 0
    next.splice(at, 0, track)
  }
  return { list: next, currentIndex: nextCurrent, changed: true }
}
