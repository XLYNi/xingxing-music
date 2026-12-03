/*
 * 队列切歌导航：下一首/上一首的模式、随机袋与顺序模式收尾规则。
 *
 * 从 usePlaybackKernel 拆出，只负责“算出下一个下标并交给 play”，
 * 不碰音频加载与状态机；队列仍是播放顺序的唯一真相源。
 */
import { useCallback } from 'react'
import { queueSignature } from '../lib/trackUtils.js'
import {
  nextShuffleIndex,
  prevShuffleIndex,
  randomNextIndex,
  pushShuffleHistory,
  popShuffleHistory,
} from '../lib/shuffleBag.js'
import { cancelCrossfade } from '../lib/crossfade.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {Record<string, string>} AudioQuality */
/** @typedef {{ autoplay?: boolean, preserveProgress?: boolean, audioQuality?: AudioQuality, startAt?: number }} PlayOptions */
/** @typedef {{ list: Track[], id?: string, ctxId?: string, bagKey?: string, random?: boolean }} PlayContext */
/** @typedef {{ key: string, signature: string, order: number[], pos: number, history: number[] }} ShuffleBag */
/**
 * @typedef {{
 *   play: (track: Track, index: number, options?: PlayOptions) => Promise<boolean | undefined>,
 *   playMode: string,
 *   shuffle: boolean,
 *   audioRef: import('react').RefObject<HTMLAudioElement | null>,
 *   currentIndexRef: import('react').MutableRefObject<number>,
 *   playContextRef: import('react').MutableRefObject<PlayContext>,
 *   playlistRef: import('react').MutableRefObject<Track[]>,
 *   setIsPlaying: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   shuffleBagRef: ShuffleBag,
 * }} TrackNavigationArgs
 */

/** @param {TrackNavigationArgs} args */
export default function useTrackNavigation({
  play,
  playMode,
  shuffle,
  audioRef,
  currentIndexRef,
  playContextRef,
  playlistRef,
  setIsPlaying,
  shuffleBagRef,
}) {
  /** @type {(options?: { natural?: boolean }) => void} */
  const nextTrack = useCallback(
    (options) => {
      // 队列是播放顺序的唯一真相源。页面上下文列表只用于展示与来源描述，
      // 不能用它的下标切歌，否则 playNext / enqueue / 拖拽后会切回旧列表。
      const list = playlistRef.current || []
      if (!Array.isArray(list) || !list.length) return
      const cur = currentIndexRef.current
      const pos = Number.isInteger(cur) && cur >= 0 && cur < list.length ? cur : -1
      // 顺序模式（播完即停）：自然播到队列最后一首时停止，不循环回第一首。
      // 手动点"下一曲"不受此限——用户主动操作仍可循环。
      if (options?.natural && playMode === 'order' && (pos < 0 || pos === list.length - 1)) {
        const audio = audioRef.current
        if (audio) {
          cancelCrossfade(audio)
          audio.pause()
          try {
            audio.currentTime = 0
          } catch (_) {}
        }
        setIsPlaying(false)
        return
      }
      const ctx = /** @type {PlayContext} */ (playContextRef.current || {})
      let nextPos
      if (ctx.random && ctx.bagKey && list.length > 1) {
        // “猜你想听”这类不放回洗牌：袋子必须与当前队列完全匹配。
        // 队列被插队/删歌/拖拽后旧下标会串歌，长度或内容指纹不匹配就重建。
        nextPos = nextShuffleIndex(shuffleBagRef, {
          key: ctx.bagKey,
          signature: queueSignature(list),
          length: list.length,
          pos,
        })
      } else if (shuffle && list.length > 1) {
        nextPos = randomNextIndex(list.length, pos)
        // 记录全局随机走过的下标，上一首才能沿真实洗牌历史回退。
        pushShuffleHistory(shuffleBagRef, pos)
      } else {
        nextPos = pos < 0 ? 0 : (pos + 1) % list.length
      }
      void play(list[nextPos], nextPos)
    },
    [
      shuffle,
      playMode,
      play,
      audioRef,
      currentIndexRef,
      playContextRef,
      playlistRef,
      setIsPlaying,
      shuffleBagRef,
    ],
  )

  const prevTrack = useCallback(() => {
    const list = playlistRef.current || []
    if (!Array.isArray(list) || !list.length) return
    const cur = currentIndexRef.current
    const bag = shuffleBagRef
    const ctx = /** @type {PlayContext} */ (playContextRef.current || {})
    let prevPos = null
    // “猜你想听”不放回洗牌：沿袋子往前退一格。
    if (ctx.random && ctx.bagKey) {
      prevPos = prevShuffleIndex(bag, {
        key: ctx.bagKey,
        signature: queueSignature(list),
        length: list.length,
      })
    }
    // 全局随机：优先沿 nextTrack 记录的真实历史回退。
    if (prevPos == null && shuffle) {
      prevPos = popShuffleHistory(bag, list.length)
    }
    if (prevPos == null) {
      // 当前索引失效时从队尾进入，不退回到来源列表的旧位置。
      prevPos = !Number.isInteger(cur) || cur <= 0 ? list.length - 1 : cur - 1
    }
    void play(list[prevPos], prevPos)
  }, [play, currentIndexRef, playlistRef, playContextRef, shuffle, shuffleBagRef])

  return { nextTrack, prevTrack }
}
