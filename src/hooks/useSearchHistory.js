/*
 * 搜索历史回调
 *
 * 只更新 React 状态；写 localStorage 是副作用，统一交给 App 的 useEffect，
 * 避免严格模式下 updater 被双调用时重复落盘。
 */
import { useCallback } from 'react'
import { addHistoryEntry } from '../lib/searchHistory.js'

/** @param {(value: string[] | ((prev: string[]) => string[])) => void} setSearchHistory */
export default function useSearchHistory(setSearchHistory) {
  /** @type {(kw: string) => void} */
  const push = useCallback((kw) => setSearchHistory((prev) => addHistoryEntry(prev, kw)), [setSearchHistory])
  const clear = () => setSearchHistory([])
  return { push, clear }
}
