/*
 * QueueContext 的值构造：播放队列。
 *
 * 队列本身只随「队列内容」变化；从 PlayerStateContext 里拆出来后，歌词行号、
 * 批量勾选和播放态更新都不再带着队列消费者一起重渲染。
 */
import { useMemo } from 'react'

/** @typedef {import('../types/models').Track} Track */

/**
 * @typedef {Object} QueueContextArgs
 * @property {Track[]} playlist
 */

/** @param {QueueContextArgs} args */
export default function useQueueContextValue({ playlist }) {
  return useMemo(() => ({ playlist }), [playlist])
}
