/*
 * 本地曲库去重的纯函数：曲库、队列、当前下标一起算，避免只改曲库后
 * 队列/播放上下文仍提着同一路径的重复对象。key 统一按 baseKey 比较，这样 `local:路径` 与带页面前缀的 `xxx|local:路径` 会被视为同一首。
 */
import { baseKey } from './trackUtils.js'

/** @typedef {import('../types/models').Track} Track */

/** @param {Track[]} library @param {Track[]} queue @param {number} currentIndex */
export function dedupeLibrarySnapshot(library, queue, currentIndex) {
  const sourceLibrary = /** @type {Track[]} */ (Array.isArray(library) ? library : [])
  const sourceQueue = /** @type {Track[]} */ (Array.isArray(queue) ? queue : [])
  const cur = Number.isInteger(currentIndex) ? currentIndex : -1

  const seenLibrary = new Set()
  const nextLibrary = []
  for (const track of sourceLibrary) {
    const key = baseKey(track?.key)
    if (seenLibrary.has(key)) continue
    seenLibrary.add(key)
    nextLibrary.push(track)
  }

  const seenQueue = new Map()
  const nextQueue = []
  let nextIndex = cur >= 0 ? -1 : cur
  let queueRemoved = 0
  for (let i = 0; i < sourceQueue.length; i += 1) {
    const track = sourceQueue[i]
    const key = baseKey(track?.key)
    if (seenQueue.has(key)) {
      queueRemoved += 1
      if (i === cur) nextIndex = seenQueue.get(key)
      continue
    }
    seenQueue.set(key, nextQueue.length)
    nextQueue.push(track)
    if (i === cur) nextIndex = nextQueue.length - 1
  }

  return {
    library: nextLibrary,
    queue: nextQueue,
    currentIndex: nextIndex,
    libraryRemoved: sourceLibrary.length - nextLibrary.length,
    queueRemoved,
  }
}
