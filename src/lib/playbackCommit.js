/*
 * 播放成功提交：只在流已真正可播后执行，集中处理解除缓冲、历史、淡入、
 * 错误清理、断点消费、后台缓存与下一首预热。
 *
 * 这里不碰 src / seek 或令牌校验；调用方必须先确认本次装仍然有效。
 */
import { baseKey } from './trackUtils.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {Record<string, string>} AudioQuality */
/** @typedef {{ preview?: boolean, clipStartMs?: number }} CacheWriteOptions */
/** @typedef {{ targetVolume?: number, durationMs?: number, isCurrent?: () => boolean }} AudioFadeOptions */
/** @typedef {{ quality?: string, url: string, preview?: boolean, clipStartMs?: number, cached?: boolean }} CachedStream */

/**
 * @typedef {Object} CommitPlaybackArgs
 * @property {HTMLAudioElement} audio
 * @property {Track} track
 * @property {number} index
 * @property {boolean} autoplay
 * @property {boolean} isLocal
 * @property {CachedStream} cached
 * @property {AudioQuality} [requestedQuality]
 * @property {{ fadeOut?: (ms: number) => void } | null} [crossfadeGhost]
 * @property {number} crossfadeMs
 * @property {{ current: HTMLAudioElement | null }} audioRef
 * @property {{ current: boolean }} bufferingRef
 * @property {{ current: number }} autoSkipChainRef
 * @property {{ current: number }} restoreSeekRef
 * @property {{ current: number } | null} [fadeInMsRef]
 * @property {{ current: Track[] | null }} playlistRef
 * @property {(v: boolean) => void} setIsBuffering
 * @property {(v: boolean) => void} setIsPlaying
 * @property {(v: string) => void} setPlayErr
 * @property {(updater: (prev: Track[]) => Track[]) => void} setHistory
 * @property {(audio: HTMLAudioElement, opts: AudioFadeOptions) => void} startAudioFade
 * @property {(track: Track, quality: string | undefined, url: string, opts?: CacheWriteOptions) => void} cacheResolvedAudio
 * @property {(track: Track, quality: AudioQuality | undefined, attempt: number) => Promise<CachedStream>} resolveUrl
 */

/** @param {CommitPlaybackArgs} args */
export function commitPlaybackSuccess({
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
}) {
  bufferingRef.current = false
  setIsBuffering(false)
  setIsPlaying(autoplay)
  if (crossfadeGhost) crossfadeGhost.fadeOut?.(crossfadeMs)
  try {
    const fadeMs = crossfadeGhost
      ? Math.max(Number(fadeInMsRef?.current) || 0, crossfadeMs)
      : Number(fadeInMsRef?.current) || 0
    if (autoplay) {
      startAudioFade(audio, {
        targetVolume: audio.volume,
        durationMs: fadeMs,
        isCurrent: () => audioRef.current === audio,
      })
    }
  } catch (_) {}
  autoSkipChainRef.current = 0
  // 重试期间前一次坏源可能已经通过全局 error 监听写入过“播放失败”；
  // 本次已经确认可播，必须把旧错误清掉，否则界面会停在失败态而实际在播。
  setPlayErr('')
  // 断点已被消费，清掉旧值，避免之后清空队列/删除当前曲再点播放时把上一首的断点套到新曲上。
  restoreSeekRef.current = 0
  setHistory((h) => [track, ...h.filter((t) => baseKey(t.key) !== baseKey(track.key))].slice(0, 100))
  // 真正起播后才把完整远程文件交给缓存：试听片段、本地文件和失败的地址都不落盘。
  if (!isLocal) {
    cacheResolvedAudio(track, cached.quality || requestedQuality?.[track.source || ''], cached.url, {
      preview: cached.preview,
      clipStartMs: cached.clipStartMs,
    })
  }
  // 后台预热下一首的取流地址。汽水签名地址可能是坏节点，仍按点击时实时取流。
  if (!isLocal) {
    const next = playlistRef.current?.[index + 1]
    if (next && next.source && next.source !== 'local' && next.source !== 'qishui') {
      setTimeout(() => {
        resolveUrl(next, requestedQuality, 0).catch(() => {})
      }, 0)
    }
  }
}
