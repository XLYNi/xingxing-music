/*
 * HistoryContext 的值构造：最近播放列表与清空动作。
 *
 * 每次起播都会写 history，单独成 Context 后，只有真正展示/清空播放记录的
 * 页面跟着更新，不再连带整个 LibraryContext 的消费者重渲染。
 */
import { useMemo } from 'react'

/** @typedef {import('../types/models').Track} Track */

/**
 * @typedef {Object} HistoryContextArgs
 * @property {Track[]} history
 * @property {import('react').Dispatch<import('react').SetStateAction<Track[]>>} setHistory
 * @property {() => void} clearPlaybackHistory
 */

/** @param {HistoryContextArgs} args */
export default function useHistoryContextValue({ history, setHistory, clearPlaybackHistory }) {
  return useMemo(
    () => ({ history, setHistory, clearPlaybackHistory }),
    [history, setHistory, clearPlaybackHistory],
  )
}
