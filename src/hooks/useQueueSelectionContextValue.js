/*
 * QueueSelectionContext 的值构造：队列批量选择。
 *
 * 勾选只影响队列页与播放动作；单独成层后，队列页勾选不会波及资料库、搜索、
 * 下载等页面，反之亦然。动作仍是 PlayerActions 里的同一批函数，这里只做值打包。
 */
import { useMemo } from 'react'

/** @typedef {import('react').Dispatch<import('react').SetStateAction<Set<number>>>} SelectedSetter */
/** @typedef {import('react').Dispatch<import('react').SetStateAction<boolean>>} BoolSetter */

/**
 * @typedef {Object} QueueSelectionContextArgs
 * @property {Set<number>} queueSelected
 * @property {boolean} queueSelectMode
 * @property {(index: number) => void} toggleQueueSelect
 * @property {SelectedSetter} setQueueSelected
 * @property {BoolSetter} setQueueSelectMode
 */

/** @param {QueueSelectionContextArgs} args */
export default function useQueueSelectionContextValue({
  queueSelected,
  queueSelectMode,
  toggleQueueSelect,
  setQueueSelected,
  setQueueSelectMode,
}) {
  return useMemo(
    () => ({ queueSelected, queueSelectMode, toggleQueueSelect, setQueueSelected, setQueueSelectMode }),
    [queueSelected, queueSelectMode, toggleQueueSelect, setQueueSelected, setQueueSelectMode],
  )
}
