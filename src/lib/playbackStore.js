/*
 * 播放会话的外部 store。目标：队列与当前索引只有一个写入源。App 只订阅快照，不再同时维护
 * useState + playlistRef/currentIndexRef 三份副本；异步回调（播放解析、
 * 队列拖拽、恢复落盘）读到的永远是同一份状态。这里刻意保持很小的手写 store：没有引入状态库，订阅语义与 timeStore 一致，React 侧用 useSyncExternalStore 接入。
 */
import { useSyncExternalStore } from 'react'

/** @typedef {{ playlist: import('../types/models').Track[], currentIndex: number }} PlaybackSnapshot */

/** @type {PlaybackSnapshot} */
let state = { playlist: [], currentIndex: -1 }
const listeners = /** @type {Set<() => void>} */ (new Set())

const emit = () => {
  for (const listener of listeners) {
    try {
      listener()
    } catch (_) {
      /* 单个订阅失败不能拖垮其他订阅者 */
    }
  }
}

/** @param {() => void} listener */
export function subscribePlayback(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getPlaybackSnapshot() {
  return state
}

export function usePlaybackSnapshot() {
  return useSyncExternalStore(subscribePlayback, getPlaybackSnapshot, getPlaybackSnapshot)
}

/** @param {import('../types/models').Track[] | ((prev: import('../types/models').Track[]) => import('../types/models').Track[])} next */
export function setPlaybackPlaylist(next) {
  const value = typeof next === 'function' ? next(state.playlist) : next
  if (!Array.isArray(value) || value === state.playlist) return
  state = { ...state, playlist: value }
  emit()
}

/** @param {number | ((prev: number) => number)} next */
export function setPlaybackIndex(next) {
  const value = typeof next === 'function' ? next(state.currentIndex) : next
  if (value === state.currentIndex) return
  state = { ...state, currentIndex: value }
  emit()
}

/* 兼容旧调用点的只读/可写 ref 外观：current 是 getter，写入直接落到 store。这样异步回调里的 `playlistRef.current` 不会再是第二份副本。 */
export const playlistRef = {
  get current() {
    return state.playlist
  },
  set current(value) {
    setPlaybackPlaylist(value)
  },
}

export const currentIndexRef = {
  get current() {
    return state.currentIndex
  },
  set current(value) {
    setPlaybackIndex(value)
  },
}

export const playbackStore = {
  getState: getPlaybackSnapshot,
  subscribe: subscribePlayback,
  setPlaylist: setPlaybackPlaylist,
  setCurrentIndex: setPlaybackIndex,
}

export default playbackStore
