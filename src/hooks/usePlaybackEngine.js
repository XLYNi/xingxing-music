/**
 * 起播引擎
 *
 * 只负责“把一首歌变成正在播放的歌”这一条链：起播状态机工厂、取流/缓存注入、
 * 缓冲令牌与连续自动跳过计数。队列编辑、切歌导航、播放请求等用户意图都留在
 * usePlaybackKernel 里，由它组合这个引擎。
 *
 * 两个 ref 由引擎持有而不是内核：它们只服务于起播与队列删除时的令牌归属，
 * 生命周期与 play 绑定，放在一起才不会出现“令牌在 A 处点亮、B 处收回”。
 */
import { useCallback, useMemo, useRef } from 'react'
import { resetShuffleBag as resetShuffleBagState } from '../lib/shuffleBag.js'
import createPlay from '../lib/playbackPlay.js'
import {
  resolveUrl as resolveUrlDefault,
  invalidateResolvedUrl as invalidateResolvedUrlDefault,
  cacheResolvedAudio as cacheResolvedAudioDefault,
} from '../lib/resolveUrl.js'

/** @template T @typedef {{ current: T }} MutableRef */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/** @typedef {Record<string, string>} AudioQuality */
/** @typedef {{ preview?: boolean, clipStartMs?: number }} CacheWriteOptions */
/** @typedef {{ url: string, quality?: string, preview?: boolean, clipStartMs?: number, cached?: boolean }} CachedStream */
/** @typedef {{ key: string, order: number[], pos: number, signature: string, history: number[] }} ShuffleBag */

/**
 * @typedef {{
 *   resolveUrl?: (track: Track, audioQuality?: AudioQuality, attempt?: number) => Promise<CachedStream>,
 *   invalidateResolvedUrl?: (track: Track | null) => void,
 *   cacheResolvedAudio?: (
 *     track: Track,
 *     quality: string | undefined,
 *     url: string,
 *     options?: CacheWriteOptions,
 *   ) => void,
 *   audioRef: MutableRef<HTMLAudioElement | null>,
 *   playTokenRef: MutableRef<number>,
 *   failedTrackRef: MutableRef<FailedTrack | null>,
 *   restoreSeekRef: MutableRef<number>,
 *   playlistRef: MutableRef<Track[]>,
 *   currentIndexRef: MutableRef<number>,
 *   bufferingRef: MutableRef<boolean>,
 *   shuffleBagRef: ShuffleBag,
 *   audioGraphRef: MutableRef<unknown>,
 *   teardownEqRef: MutableRef<((restore: boolean) => void) | null>,
 *   audioQualityRef: MutableRef<AudioQuality>,
 *   autoSkipFailedRef: MutableRef<boolean>,
 *   fadeInMsRef: MutableRef<number>,
 *   crossfadeMsRef: MutableRef<number>,
 *   nextTrackRef: MutableRef<((options?: { natural?: boolean, autoSkip?: boolean }) => void) | null>,
 *   setCurrentIndex: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setIsPlaying: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setIsBuffering: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setCurrentTime: (value: number) => void,
 *   setDuration: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setPlayErr: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setToast: import('react').Dispatch<
 *     import('react').SetStateAction<import('../types/settings').ToastMessage | null>
 *   >,
 *   setHistory: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 * }} PlaybackEngineArgs
 */

/** @param {PlaybackEngineArgs} args */
export default function usePlaybackEngine({
  resolveUrl = resolveUrlDefault,
  invalidateResolvedUrl = invalidateResolvedUrlDefault,
  cacheResolvedAudio = cacheResolvedAudioDefault,
  audioRef,
  playTokenRef,
  failedTrackRef,
  restoreSeekRef,
  playlistRef,
  currentIndexRef,
  bufferingRef,
  // 注意：这是洗牌袋对象本身（App 传 shuffleBagRef.current），不是 React ref。
  shuffleBagRef,
  audioGraphRef,
  teardownEqRef,
  audioQualityRef,
  autoSkipFailedRef,
  fadeInMsRef,
  crossfadeMsRef,
  nextTrackRef,
  setCurrentIndex,
  setIsPlaying,
  setIsBuffering,
  setCurrentTime,
  setDuration,
  setPlayErr,
  setToast,
  setHistory,
}) {
  // 谁把“缓冲中”点亮了：令牌作废时要由点亮者自己收回，否则删当前曲/清队列后
  // 会停在“取流中…”永不消失（新起播已接管时不能误收，所以用令牌判定归属）
  const bufferingTokenRef = useRef(0)
  // 连续自动跳过的上限：整张队列都取流失败时，不能无限“跳下一首”转圈。
  const autoSkipChainRef = useRef(0)
  // 队列发生任何顺序或内容变化后，旧洗牌袋索引失效。统一清空，
  // nextTrack 发现 key 或长度不匹配时会按当前队列重建，避免串用别的列表。
  const resetShuffleBag = useCallback(() => {
    resetShuffleBagState(shuffleBagRef)
  }, [shuffleBagRef])

  // 起播状态机本体在 lib/playbackPlay.js：这里只把注入项打包进工厂，
  // 依赖数组与原 useCallback 完全一致，超时/令牌/回滚语义不变。
  const play = useMemo(
    () =>
      createPlay({
        resolveUrl,
        invalidateResolvedUrl,
        cacheResolvedAudio,
        audioRef,
        playTokenRef,
        failedTrackRef,
        restoreSeekRef,
        playlistRef,
        currentIndexRef,
        bufferingRef,
        bufferingTokenRef,
        autoSkipChainRef,
        audioGraphRef,
        teardownEqRef,
        audioQualityRef,
        autoSkipFailedRef,
        fadeInMsRef,
        crossfadeMsRef,
        nextTrackRef,
        setCurrentIndex,
        setIsPlaying,
        setIsBuffering,
        setCurrentTime,
        setDuration,
        setPlayErr,
        setToast,
        setHistory,
      }),
    [
      audioGraphRef,
      audioQualityRef,
      audioRef,
      autoSkipFailedRef,
      cacheResolvedAudio,
      fadeInMsRef,
      crossfadeMsRef,
      setToast,
      invalidateResolvedUrl,
      nextTrackRef,
      bufferingRef,
      currentIndexRef,
      failedTrackRef,
      playlistRef,
      playTokenRef,
      resolveUrl,
      restoreSeekRef,
      setCurrentIndex,
      setCurrentTime,
      setDuration,
      setHistory,
      setIsBuffering,
      setIsPlaying,
      setPlayErr,
      teardownEqRef,
    ],
  )

  return { play, bufferingTokenRef, autoSkipChainRef, resetShuffleBag }
}
