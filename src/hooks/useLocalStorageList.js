/* 仅用于小型 UI 列表的 localStorage 读写（播放历史、搜索历史）。注意：本地曲库/歌单不走这里——它们必须走主进程 JSON，避免 5MB 配额打爆。 */
import { useEffect, useRef, useState } from 'react'

/** @param {string} key @param {number} limit */
function readList(key, limit) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]')
    if (!Array.isArray(value)) return []
    return limit > 0 ? value.slice(0, limit) : value
  } catch {
    return []
  }
}

/** @param {string} key @param {unknown[]} list */
function writeList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch (_) {
    // 历史记录写盘失败不应打断主流程；容量清理由调用方决定
  }
}

/**
 * @template T
 * @param {string} key
 * @param {{ limit?: number }} [options]
 * @returns {[T[], import('react').Dispatch<import('react').SetStateAction<T[]>>]}
 */
export default function useLocalStorageList(key, { limit = 0 } = {}) {
  const [list, setList] = useState(/** @type {() => T[]} */ (() => /** @type {T[]} */ (readList(key, limit))))
  const keyRef = useRef(key)
  const listRef = useRef(list)
  listRef.current = list

  // 正常更新延后到空闲帧；连续更新只保留最后一版。
  // 这个 effect 必须声明在 key 切换 effect 之前：key 刚变的这一帧 keyRef 还是旧值，直接 return，绝不能让旧 list 排队写进新 key。
  useEffect(() => {
    if (keyRef.current !== key) return
    let timer = 0
    let idle = 0
    let cancelled = false
    const write = () => {
      if (cancelled) return
      writeList(key, list)
    }
    if (typeof requestIdleCallback === 'function') {
      idle = requestIdleCallback(write, { timeout: 1200 })
    } else {
      timer = setTimeout(write, 0)
    }
    return () => {
      cancelled = true
      if (idle) cancelIdleCallback(idle)
      if (timer) clearTimeout(timer)
    }
  }, [key, limit, list])

  // key 变化时先重读新 key，绝不能把旧列表写进新 key。
  // 旧 key 的收尾只在 key 真正变化/组件卸载时做一次；不能把"每次 list
  // 变化都会执行的 effect cleanup"当成卸载，否则每个中间列表都被同步写一遍，requestIdleCallback 的节流等于白做。
  useEffect(() => {
    const previousKey = keyRef.current
    if (previousKey !== key) {
      keyRef.current = key
      const next = /** @type {T[]} */ (readList(key, limit))
      listRef.current = next
      setList(next)
    }
    return () => writeList(previousKey, listRef.current)
  }, [key, limit])

  return [list, setList]
}
