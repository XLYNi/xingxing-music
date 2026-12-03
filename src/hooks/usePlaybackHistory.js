/*
 * 播放历史：最近 100 首，localStorage 持久化，重启后仍保留。
 * 清空动作与 HistoryContext 值一起收口，App 不再同时持有存取和派生。
 */
import { useCallback } from 'react'
import useLocalStorageList from './useLocalStorageList.js'
import useHistoryContextValue from './useHistoryContextValue.js'

/** @param {{ setToast: (toast: { text: string }) => void }} args */
export default function usePlaybackHistory({ setToast }) {
  const [history, setHistory] = useLocalStorageList('xx-history', { limit: 100 })

  const clearPlaybackHistory = useCallback(() => {
    setHistory([])
    setToast({ text: '最近播放已清空' })
  }, [setHistory, setToast])

  const historyContextValue = useHistoryContextValue({
    history,
    setHistory,
    clearPlaybackHistory,
  })

  return { history, setHistory, clearPlaybackHistory, historyContextValue }
}
