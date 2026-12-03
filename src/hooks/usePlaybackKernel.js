/*
 * 播放内核：播放状态机、切歌与模式联动，并组合队列编辑/播放请求两个领域 hook。
 *
 * 依赖全部通过参数显式注入（ref 与 setter 由 App 传入），便于测试与复用。
 * 队列与当前索引以 lib/playbackStore.js 为唯一来源。
 */
import { useCallback, useRef } from 'react'
import useQueueMutations from './useQueueMutations.js'
import usePlaybackRequests from './usePlaybackRequests.js'
import useTrackNavigation from './useTrackNavigation.js'
import usePlaybackToggle from './usePlaybackToggle.js'
import { baseKey } from '../lib/trackUtils.js'
import { resetShuffleBag as resetShuffleBagState } from '../lib/shuffleBag.js'
import { canUseWebAudio } from '../lib/mediaCors.js'
import { prepareAudioOutput } from '../lib/audioOutput.js'
import { cancelCrossfade, startCrossfadeGhost } from '../lib/crossfade.js'
import { cancelAudioFade, startAudioFade } from '../lib/audioFade.js'
import {
  resolveUrl as resolveUrlDefault,
  invalidateResolvedUrl as invalidateResolvedUrlDefault,
  cacheResolvedAudio as cacheResolvedAudioDefault,
} from '../lib/resolveUrl.js'
import { applyStartAt, armClipSeek, dropClipSeek, waitForAudioReady } from '../lib/audioLoad.js'
import {
  isLocalTrack,
  resolveAttemptLimit,
  takePlayToken,
  isPlayTokenCurrent,
} from '../lib/playbackResolve.js'
import { resolveStreamWithRetry } from '../lib/streamResolver.js'
import { rollbackFailedPlay } from '../lib/playbackRollback.js'
import { commitPlaybackSuccess } from '../lib/playbackCommit.js'

/** @template T @typedef {{ current: T }} MutableRef */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/** @typedef {Record<string, string>} AudioQuality */
/** @typedef {{ preview?: boolean, clipStartMs?: number }} CacheWriteOptions */
/** @typedef {{ url: string, quality?: string, preview?: boolean, clipStartMs?: number, cached?: boolean }} CachedStream */
/** @typedef {{ key: string, order: number[], pos: number, signature: string, history: number[] }} ShuffleBag */
/** @typedef {{ list: Track[], id?: string, ctxId?: string, bagKey?: string, random?: boolean }} PlayContext */
/** @typedef {{ status: 'ok' | 'failed' | 'cancelled', result?: unknown, error?: unknown, cached?: CachedStream, attempts: number, definitive?: boolean }} ResolveOutcome */
/** @typedef {{ autoplay?: boolean, preserveProgress?: boolean, audioQuality?: AudioQuality, startAt?: number }} PlayOptions */
/**
 * @typedef {{
 *   confirm: import('../types/settings').ConfirmFn,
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
 *   playContextRef: MutableRef<PlayContext>,
 *   contextListsRef: MutableRef<Record<string, Track[]>>,
 *   shuffleBagRef: ShuffleBag,
 *   audioGraphRef: MutableRef<unknown>,
 *   teardownEqRef: MutableRef<((restore: boolean) => void) | null>,
 *   dragIndexRef: MutableRef<number | null>,
 *   dragListIdRef: MutableRef<string | null>,
 *   dragTrackRef: MutableRef<Track | null>,
 *   shuffle: boolean,
 *   playMode: string,
 *   audioQualityRef: MutableRef<AudioQuality>,
 *   autoSkipFailedRef: MutableRef<boolean>,
 *   fadeInMsRef: MutableRef<number>,
 *   crossfadeMsRef: MutableRef<number>,
 *   nextTrackRef: MutableRef<((options?: { natural?: boolean, autoSkip?: boolean }) => void) | null>,
 *   setPlaylist: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setCurrentIndex: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setIsPlaying: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setIsBuffering: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setCurrentTime: (value: number) => void,
 *   setDuration: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setPlayErr: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setToast: import('react').Dispatch<import('react').SetStateAction<import('../types/settings').ToastMessage | null>>,
 *   setHistory: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setPlayMode: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setQueueSelected: import('react').Dispatch<import('react').SetStateAction<Set<number>>>,
 *   setQueueSelectMode: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   moveTrackInPlaylist: (id: string, from: number, to: number) => void,
 * }} PlaybackKernelArgs
 */

/** @param {PlaybackKernelArgs} args */
export default function usePlaybackKernel({
  confirm,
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
  playContextRef,
  contextListsRef,
  // 注意：这是洗牌袋对象本身（App 传 shuffleBagRef.current），不是 React ref。
  shuffleBagRef,
  audioGraphRef,
  teardownEqRef,
  dragIndexRef,
  dragListIdRef,
  dragTrackRef,
  shuffle,
  playMode,
  audioQualityRef,
  autoSkipFailedRef,
  fadeInMsRef,
  crossfadeMsRef,
  nextTrackRef,
  setPlaylist,
  setCurrentIndex,
  setIsPlaying,
  setIsBuffering,
  setCurrentTime,
  setDuration,
  setPlayErr,
  setToast,
  setHistory,
  setPlayMode,
  setQueueSelected,
  setQueueSelectMode,
  moveTrackInPlaylist,
}) {
  // 谁把"缓冲中"点亮了：令牌作废时要由点亮者自己收回，否则删当前曲/清队列后
  // 会停在"取流中…"永不消失（新起播已接管时不能误收，所以用令牌判定归属）
  const bufferingTokenRef = useRef(0)
  // 连续自动跳过的上限：整张队列都取流失败时，不能无限“跳下一首”转圈。
  const autoSkipChainRef = useRef(0)
  // 队列发生任何顺序或内容变化后，旧洗牌袋索引失效。统一清空，
  // nextTrack 发现 key 或长度不匹配时会按当前队列重建，避免串用别的列表。
  const resetShuffleBag = useCallback(() => {
    resetShuffleBagState(shuffleBagRef)
  }, [shuffleBagRef])
  // 单向播放状态机。
  // 语义：先解析地址 → 元数据立即提交（标题/进度归零，给用户即时反馈）→ 等 audio 真正
  // 可播（canplay）→ 才标记播放中、写历史。解析/起播失败则完整回滚（音源、索引、播放态），杜绝"标题切了声音没切""加载中点下一首被吞/重播当前""失败曲污染最近播放"。
  // 令牌 token 在每次点歌时递增，任何过期异步结果一律作废，互不串台。
  /** @type {(track: Track, index: number, options?: PlayOptions) => Promise<boolean | undefined>} */
  const play = useCallback(
    async (track, index, options) => {
      if (!track) return
      // 队列索引必须合法；否则 currentIndex 会落成 undefined，后续切歌/删除全部错位。
      if (!Number.isInteger(index) || index < 0) return
      const autoplay = options?.autoplay !== false
      const preserveProgress = options?.preserveProgress === true
      const requestedQuality = options?.audioQuality || audioQualityRef.current
      const startAt = Number(options?.startAt) || 0
      let audio = audioRef.current
      if (!audio) return
      // 切歌前快照必须在 teardownEq 之前取：拆线会清掉 audio.src，之后解析失败时就没有可回滚的上一首了。
      const prevIndex = currentIndexRef.current
      const prevSrc = audio.src
      const prevTime = audio.currentTime
      const prevDuration = Number.isFinite(audio.duration) ? audio.duration : 0
      const prevPaused = audio.paused
      const token = takePlayToken(playTokenRef) // 每次点歌让旧请求令牌过期
      setPlayErr('')
      failedTrackRef.current = null
      const valid = () => isPlayTokenCurrent(playTokenRef, token)
      // 令牌已失效时，把"本次点亮的缓冲态"收回去；不属于本次的（已被新起播接管）不动
      const releaseBuffering = () => {
        if (bufferingTokenRef.current === token && bufferingRef.current) {
          bufferingRef.current = false
          setIsBuffering(false)
          bufferingTokenRef.current = 0
        }
      }
      const stale = () => {
        if (valid()) return false
        releaseBuffering()
        return true
      }

      // 切歌时做交叉淡化：手动下一首和自然播完前的自动切歌都适用；
      // 同一首重载、断点续播、均衡器接管时跳过。
      // 影子音频只延续旧曲的尾音，不参与 currentIndex / 播放态 / 媒体会话。
      const crossfadeMs = Number(crossfadeMsRef?.current) || 0
      const outgoingTrack = playlistRef.current?.[prevIndex]
      const sameTrack = outgoingTrack && track?.key && baseKey(outgoingTrack.key) === baseKey(track.key)
      let crossfadeGhost = null
      cancelCrossfade(audio)
      if (
        crossfadeMs > 0 &&
        autoplay &&
        !preserveProgress &&
        !sameTrack &&
        !audioGraphRef.current &&
        !audio.paused
      ) {
        crossfadeGhost = startCrossfadeGhost(audio)
      }

      // 先停掉旧音源，再切标题/索引。否则解析失败回滚时旧歌仍在响，而界面已经显示新歌（"标题切了声音没切"的根因）。
      try {
        audio.pause()
      } catch (_) {}

      // 意图先行：标题/索引立刻指向目标曲目，进度归零；缓冲期屏蔽旧曲残留的进度回填
      setCurrentIndex(index)
      if (!preserveProgress) {
        setCurrentTime(0)
        setDuration(0)
      }
      setIsBuffering(true)
      bufferingRef.current = true
      bufferingTokenRef.current = token

      /** @type {(() => void) | null} */
      let seekClip = null
      let succeeded = false
      // 在线音源第一次解析出的地址可能落在坏边缘节点或已过期；失败后必须重新解析，
      // 不能拿同一个 URL 连续重试。重试策略在 lib/streamResolver.js：这里只提供
      // “解析地址”和“装载单次地址”两个副作用。
      const isLocal = isLocalTrack(track)
      const maxAttempts = resolveAttemptLimit(track)

      // 单次装载：设置 src、处理 EQ/CORS、等 canplay，并提交成功态。
      /** @param {CachedStream} cached */
      const loadAttempt = async (cached) => {
        // 均衡器接管期间，在线源必须带 CORS 才能出声；先由主进程看响应头，
        // 不支持就拆掉 EQ 再用干净元素播放，绝不让用户听到“静音的成功播放”。
        audio = await prepareAudioOutput(audio, {
          url: cached.url,
          isLocal,
          eqActive: !!audioGraphRef.current,
          canUseWebAudio,
          getAudio: () => audioRef.current,
          teardownEq: () => teardownEqRef.current?.(false),
          onEqUnsupported: () => setToast?.({ text: '当前在线音源不支持均衡器，已自动关闭' }),
          isStale: stale,
        })
        if (!audio) return
        audio.src = cached.url
        // 汽水试听段只对整首音频按片段起点跳转；预览文件必须从 0 开始。
        seekClip = armClipSeek(audio, cached, { isStale: () => !valid() })
        // 等"可播"信号而非只等 play 被调用——加载期间收到新切歌指令时，令牌变化会让本次结果作废，不会把旧曲从头重播当成"切歌成功"。
        // 实时切音质时只加载、不自动起播；暂停态必须保持暂停。
        await waitForAudioReady(audio, { autoplay, isStale: () => !valid() })
        if (stale()) return
        // canplay 可能早于 loadedmetadata：已经拿到 metadata 就立即补 seek，否则保留监听等 loadedmetadata。
        if (seekClip && audio.readyState >= 1) {
          seekClip()
          seekClip = null
        }
        // 续播：解析成功后跳到保存的断点。放在 canplay 之后，元素已可 seek。
        if (startAt > 0) setCurrentTime(applyStartAt(audio, startAt))
        commitPlaybackSuccess({
          audio,
          track,
          index,
          autoplay,
          isLocal,
          cached,
          requestedQuality,
          crossfadeGhost,
          crossfadeMs,
          audioRef,
          bufferingRef,
          autoSkipChainRef,
          restoreSeekRef,
          fadeInMsRef,
          playlistRef,
          setIsBuffering,
          setIsPlaying,
          setPlayErr,
          setHistory,
          startAudioFade,
          cacheResolvedAudio,
          resolveUrl,
        })
        succeeded = true
        // 明确返回成功，reloadCurrent 才能区分起播失败。
        return true
      }

      /** @type {ResolveOutcome} */
      let outcome
      try {
        outcome = /** @type {ResolveOutcome} */ (
          await resolveStreamWithRetry({
            resolve: (/** @type {number} */ attempt) => resolveUrl(track, requestedQuality, attempt),
            load: loadAttempt,
            isStale: stale,
            isLocal,
            maxAttempts,
            invalidate: () => {
              if (!isLocal) invalidateResolvedUrl(track)
            },
            onRetry: async () => {
              // 每次重试前摘掉试听段 seek 监听并停掉当前坏源，否则旧 src 的监听/错误态会残留。
              if (seekClip) {
                dropClipSeek(audio, seekClip)
                seekClip = null
              }
              try {
                audio?.pause()
              } catch (_) {}
            },
          })
        )
        succeeded = outcome.status === 'ok' && outcome.result === true
      } finally {
        // 令牌可能已被新一次切歌作废，但监听函数是本次闭包自己的引用，一律摘掉都不误伤。
        // 只有「成功且还没拿到 metadata」才需要保留监听；失败/回滚时必须摘掉。
        if (seekClip && (!succeeded || !valid())) dropClipSeek(audio, seekClip)
      }
      if (outcome.status === 'ok') {
        // 极少数提前 return（音频元素被换掉）没有真正装载成功，保持原来的静默退出。
        if (outcome.result === true) return true
        return
      }
      const lastErr = outcome.error
      if (stale()) return
      await rollbackFailedPlay({
        audio,
        prevSrc,
        prevTime,
        prevDuration,
        prevPaused,
        prevIndex,
        crossfadeGhost,
        bufferingRef,
        setIsBuffering,
        setCurrentIndex,
        setDuration,
        setCurrentTime,
        setIsPlaying,
        valid,
        cancelAudioFade,
        failedTrackRef,
        track,
        index,
        lastErr,
        setPlayErr,
        autoSkipFailedRef,
        autoSkipChainRef,
        playlistRef,
        nextTrackRef,
      })
    },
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

  // 播放请求入口：点歌、重试、实时切音质、入队并播、播放全部、从来源列表起播。
  // 这些函数只解释用户意图，真正的解析/装载/提交/回滚仍由上面的 play 完成。
  const { playAt, retryPlay, reloadCurrent, addAndPlay, playAll, shuffleAll, playFromList } =
    usePlaybackRequests({
      play,
      setToast,
      audioRef,
      currentIndexRef,
      failedTrackRef,
      playlistRef,
      playContextRef,
      shuffleBagRef,
      resetShuffleBag,
      setPlaylist,
      setPlayMode,
    })

  // 队列编辑域：删除/清空/排序/拖拽/选择/入队全部交给独立 hook，
  // 内核只保留起播、切歌、播放请求与模式联动。
  const {
    resetCurrentAfterRemoval,
    removeFromQueue,
    clearQueue,
    removeSelectedFromQueue,
    moveTrackInQueue,
    onDragStartStable,
    onDragEndStable,
    onDropPlaylist,
    toggleQueueSelect,
    confirmRemoveFromQueue,
    enqueueTracks,
    onDropQueue,
    dropOnQueue,
  } = useQueueMutations({
    confirm,
    audioRef,
    playTokenRef,
    failedTrackRef,
    restoreSeekRef,
    bufferingRef,
    bufferingTokenRef,
    autoSkipChainRef,
    playlistRef,
    currentIndexRef,
    playContextRef,
    shuffleBagRef,
    dragIndexRef,
    dragListIdRef,
    dragTrackRef,
    resetShuffleBag,
    setPlaylist,
    setCurrentIndex,
    setIsPlaying,
    setIsBuffering,
    setCurrentTime,
    setDuration,
    setPlayErr,
    setQueueSelected,
    setQueueSelectMode,
    moveTrackInPlaylist,
  })

  const { nextTrack, prevTrack } = useTrackNavigation({
    play,
    playMode,
    shuffle,
    audioRef,
    currentIndexRef,
    playContextRef,
    playlistRef,
    setIsPlaying,
    shuffleBagRef,
  })

  const { togglePlay } = usePlaybackToggle({
    play,
    audioRef,
    currentIndexRef,
    playlistRef,
    restoreSeekRef,
    setIsPlaying,
  })

  return {
    play,
    playAt,
    retryPlay,
    reloadCurrent,
    resetCurrentAfterRemoval,
    removeFromQueue,
    clearQueue,
    removeSelectedFromQueue,
    moveTrackInQueue,
    onDragStartStable,
    onDragEndStable,
    onDropQueue,
    onDropPlaylist,
    dropOnQueue,
    toggleQueueSelect,
    confirmRemoveFromQueue,
    enqueueTracks,
    addAndPlay,
    playAll,
    shuffleAll,
    playFromList,
    nextTrack,
    prevTrack,
    togglePlay,
  }
}
