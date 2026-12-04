/*
 * 洗牌袋纯逻辑：维护“不放回随机”的队列序列与全局随机的回退历史。
 *
 * 袋子里只存队列实例下标，因此队列内容/顺序一变就必须让旧袋失效：
 * - key 标识这是哪一组上下文（如“猜你想听”的 bagKey）；
 * - signature 是队列内容指纹，长度相同但顺序变化也能识别；
 * - order 是一轮内不重复的实例下标；
 * - history 只服务全局随机模式的“上一首”，最多保留 200 步。
 */

import { shuffledIndices } from './trackUtils.js'

/**
 * @typedef {Object} ShuffleBag
 * @property {string} key
 * @property {string} signature
 * @property {number[]} order
 * @property {number} pos
 * @property {number[]} history
 */

/** @param {ShuffleBag | null | undefined} bag */
export function resetShuffleBag(bag) {
  if (!bag) return
  bag.key = ''
  bag.signature = ''
  bag.order = []
  bag.pos = -1
  bag.history = []
}

/**
 * @param {ShuffleBag | null | undefined} bag
 * @param {{ key?: string, signature?: string, length?: number }} [options]
 */
export function isShuffleBagCurrent(bag, { key, signature, length } = {}) {
  return Boolean(
    bag &&
    key &&
    bag.key === key &&
    Array.isArray(bag.order) &&
    bag.order.length === length &&
    bag.signature === signature,
  )
}

/**
 * @param {ShuffleBag | null | undefined} bag
 * @param {{ key?: string, signature?: string, length?: number, atIndex?: number }} [options]
 */
export function primeShuffleBag(bag, { key, signature = '', length = 0, atIndex = -1 } = {}) {
  if (!bag || !key || !Number.isInteger(length) || length <= 0) return false
  bag.key = key
  bag.signature = signature
  bag.order = shuffledIndices(length)
  bag.pos = Number.isInteger(atIndex) && atIndex >= 0 ? bag.order.indexOf(atIndex) : -1
  return true
}

// 队列没变时默认保持原游标；seek=true 才把游标对到目标曲目（用户主动点歌）。
// 变了才重建，避免每次起播都重洗一轮。
/**
 * @param {ShuffleBag | null | undefined} bag
 * @param {{ key?: string, signature?: string, length?: number, atIndex?: number, seek?: boolean }} [opts]
 */
export function ensureShuffleBag(bag, opts = {}) {
  const length = opts.length ?? 0
  const atIndex = opts.atIndex ?? -1
  if (!bag || !opts.key || !Number.isInteger(length) || length <= 0) return false
  if (isShuffleBagCurrent(bag, opts)) {
    if (opts.seek && Number.isInteger(atIndex) && atIndex >= 0) {
      const at = bag.order.indexOf(atIndex)
      if (at >= 0) bag.pos = at
    }
    return false
  }
  return primeShuffleBag(bag, opts)
}

// 纯入队只追加下标，不重洗；同时更新内容指纹，否则 nextTrack 会因指纹不符把追加的序列丢掉。
/**
 * @param {ShuffleBag | null | undefined} bag
 * @param {{ oldLength?: number, oldSignature?: string, freshCount?: number, nextSignature?: string }} [options]
 */
export function appendShuffleBag(
  bag,
  { oldLength = 0, oldSignature = '', freshCount = 0, nextSignature = '' } = {},
) {
  if (!bag || !bag.key || !Array.isArray(bag.order)) return false
  if (bag.order.length !== oldLength) return false
  // 长度相同但内容/顺序已变的袋子不能追加：旧下标可能指向别的歌。
  if (bag.signature !== oldSignature) return false
  if (!Number.isInteger(freshCount) || freshCount <= 0) return false
  const appended = shuffledIndices(freshCount).map((index) => oldLength + index)
  bag.order.push(...appended)
  bag.signature = nextSignature
  return true
}

// 下一首（不放回）：走完一轮自动重洗，且新一轮第一首不会立刻重复当前曲。
/**
 * @param {ShuffleBag | null | undefined} bag
 * @param {{ key?: string, signature?: string, length?: number, pos?: number }} [options]
 */
export function nextShuffleIndex(bag, { key, signature, length, pos } = {}) {
  const n = length ?? 0
  if (!bag || !key || n <= 0) return -1
  const current = typeof pos === 'number' && Number.isInteger(pos) && pos >= 0 && pos < n ? pos : -1
  ensureShuffleBag(bag, { key, signature, length: n, atIndex: current })
  let at = Number.isInteger(bag.pos) && bag.pos >= 0 ? bag.pos + 1 : 0
  if (at >= n) {
    bag.order = shuffledIndices(n)
    if (n > 1 && bag.order[0] === current) {
      const swapAt = 1 + Math.floor(Math.random() * (n - 1))
      ;[bag.order[0], bag.order[swapAt]] = [bag.order[swapAt], bag.order[0]]
    }
    at = 0
  }
  bag.pos = at
  const next = bag.order[at]
  if (!Number.isInteger(next) || next < 0 || next >= n) {
    return current < 0 ? 0 : (current + 1) % n
  }
  return next
}

// 上一首（不放回）：袋子失效时返回 null，由调用方决定是否退回全局随机历史。
/**
 * @param {ShuffleBag | null | undefined} bag
 * @param {{ key?: string, signature?: string, length?: number }} [options]
 */
export function prevShuffleIndex(bag, { key, signature, length } = {}) {
  const n = length ?? 0
  if (!bag || !key || n <= 0 || !isShuffleBagCurrent(bag, { key, signature, length: n })) return null
  const at = Number.isInteger(bag.pos) ? bag.pos : -1
  const prev = at > 0 ? bag.order[at - 1] : bag.order[n - 1]
  if (!Number.isInteger(prev) || prev < 0 || prev >= n) return null
  bag.pos = bag.order.indexOf(prev)
  return prev
}

/**
 * @param {number} length
 * @param {number} pos
 * @param {() => number} [rng]
 */
export function randomNextIndex(length, pos, rng = Math.random) {
  const n = Number.isInteger(length) ? length : 0
  if (n <= 1) return 0
  const current = Number.isInteger(pos) && pos >= 0 && pos < n ? pos : -1
  // rng 可注入：传入恒返回 1 的实现会让 do/while 死循环。给 32 次上限，
  // 兜底退回顺序下一位（n > 1 时必然不等于 current）。
  let next = current
  for (let i = 0; i < 32; i++) {
    next = Math.min(n - 1, Math.max(0, Math.floor(rng() * n)))
    if (next !== current) return next
  }
  return (current + 1) % n
}

/**
 * @param {ShuffleBag | null | undefined} bag
 * @param {number} pos
 */
export function pushShuffleHistory(bag, pos) {
  if (!bag) return
  if (!Array.isArray(bag.history)) bag.history = []
  if (Number.isInteger(pos) && pos >= 0) bag.history.push(pos)
  if (bag.history.length > 200) bag.history.shift()
}

/**
 * @param {ShuffleBag | null | undefined} bag
 * @param {number} length
 */
export function popShuffleHistory(bag, length) {
  if (!bag || !Array.isArray(bag.history) || !bag.history.length) return null
  const popped = bag.history.pop()
  if (typeof popped === 'number' && Number.isInteger(popped) && popped >= 0 && popped < length) return popped
  return null
}
