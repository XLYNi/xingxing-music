/*
 * 播放状态机：解析地址 → 元数据立即提交 → 等 canplay → 提交播放态 → 失败沿队列前进。
 *
 * 这里只编排副作用，不持有 React 状态：ref 与 setter 全部由内核 hook 注入，
 * 因此可以在纯 Node 环境用假 audio 直接驱动，不需要渲染 React 树。
 * 队列与当前索引仍以 lib/playbackStore.js 为唯一来源。
 */
import { baseKey } from './trackUtils.js'
import { canUseWebAudio } from './mediaCors.js'
import { prepareAudioOutput } from './audioOutput.js'
import { cancelCrossfade, startCrossfadeGhost } from './crossfade.js'
import { cancelAudioFade, startAudioFade } from './audioFade.js'
import { applyStartAt, armClipSeek, dropClipSeek, waitForAudioReady } from './audioLoad.js'
import { setClipOffset } from './clipClock.js'
import { isLocalTrack, resolveAttemptLimit, takePlayToken, isPlayTokenCurrent } from './playbackResolve.js'
import { resolveStreamWithRetry } from './streamResolver.js'
import { handlePlayFailure } from './playbackFailure.js'
import { commitPlaybackSuccess } from './playbackCommit.js'
import { alternateTracks } from './playbackAlternates.js'

/** @template T @typedef {{ current: T }} MutableRef */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/** @typedef {Record<string, string>} AudioQuality */
/** @typedef {{ preview?: boolean, clipStartMs?: number }} CacheWriteOptions */
/** @typedef {{ url: string, quality?: string, preview?: boolean, clipStartMs?: number, cached?: boolean }} CachedStream */
/** @typedef {{ autoplay?: boolean, preserveProgress?: boolean, audioQuality?: AudioQuality, startAt?: number }} PlayOptions */
/** @typedef {{ status: 'ok' | 'failed' | 'cancelled', result?: unknown, error?: unknown, cached?: CachedStream, attempts: number, definitive?: boolean }} ResolveOutcome */
/**
 * @typedef {{
 *   resolveUrl: (track: Track, audioQuality?: AudioQuality, attempt?: number) => Promise<CachedStream>,
 *   invalidateResolvedUrl: (track: Track | null) => void,
 *   cacheResolvedAudio: (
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
 *   bufferingTokenRef: MutableRef<number>,
 *   autoSkipChainRef: MutableRef<number>,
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
 * }} PlaybackPlayArgs
 */

/**
 * 生成 `play`：解析 → 装载 → 提交 → 回滚的单向状态机。
 * 令牌 token 在每次点歌时递增，任何过期异步结果一律作废，互不串台。
 * @param {PlaybackPlayArgs} args
 */
export default function createPlay({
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
  /** @type {(track: Track, index: number, options?: PlayOptions) => Promise<boolean | undefined>} */
  return async function play(track, index, options) {
    if (!track) return
    // 队列索引必须合法；否则 currentIndex 会落成 undefined，后续切歌/删除全部错位。
    if (!Number.isInteger(index) || index < 0) return
    const autoplay = options?.autoplay !== false
    const preserveProgress = options?.preserveProgress === true
    const requestedQuality = options?.audioQuality || audioQualityRef.current
    const startAt = Number(options?.startAt) || 0
    let audio = audioRef.current
    if (!audio) return
    // 切歌前只需要记下“上一首”是谁：交叉淡化要用它判断是不是同一首。
    // 失败不再回滚上一首，所以音源/进度快照一并删掉。
    const prevIndex = currentIndexRef.current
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
    // 切歌先清掉上一首的试听偏移，解析/装载成功后再按本次流重新写。
    setClipOffset(null)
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
    // 落雪热度榜合并了四个平台的同曲条目：主源明确无版权/无音源时，
    // 后面还有同曲的其他平台可试。只在 definitive 终态展开，避免把超时
    // 失败也拖成四份 15 秒的取流。
    const altTracks = isLocal ? [] : alternateTracks(track)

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
      // 试听片段：媒体 0 秒对应整首歌的 clipStartMs，歌词侧据此换算行号。
      setClipOffset(cached)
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
    /** @type {unknown} */
    let lastErr = outcome.error
    // definitive 是明确无源；attempts===1 则说明第一次就被源拒绝/直接失败，
    // 再重试同一平台也不会变。两种情况才值得换同曲的其他平台，超时重试不在此列。
    if ((outcome.definitive || outcome.attempts === 1) && altTracks.length) {
      for (const alt of altTracks) {
        if (stale()) return
        // 上一个候选留下的片段监听/坏源必须先收掉，否则 alt 的 canplay 会被旧监听干扰。
        if (seekClip) {
          dropClipSeek(audio, seekClip)
          seekClip = null
        }
        try {
          audio?.pause()
        } catch (_) {}
        try {
          const cached = await resolveUrl(alt, requestedQuality, 0)
          if (stale()) return
          const loaded = await loadAttempt(cached)
          if (loaded === true) return true
        } catch (error) {
          lastErr = error
        }
      }
      if (seekClip) {
        dropClipSeek(audio, seekClip)
        seekClip = null
      }
      setClipOffset(null)
    }
    if (stale()) return
    handlePlayFailure({
      audio,
      crossfadeGhost,
      bufferingRef,
      setIsBuffering,
      setIsPlaying,
      valid,
      cancelAudioFade,
      failedTrackRef,
      track,
      index,
      lastErr,
      setPlayErr,
      autoSkipChainRef,
      playlistRef,
      nextTrackRef,
    })
  }
}
