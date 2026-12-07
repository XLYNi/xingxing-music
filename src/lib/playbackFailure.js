/*
 * 播放失败终态：不再回滚到上一首，直接沿队列往后跳。
 *
 * 用户在起播失败时想听的是“下一首”，不是把刚停掉的旧歌再放回来；
 * 旧实现先恢复上一首音源、索引和进度，再等 600ms 才跳，既多一次回声风险，
 * 也让界面在“失败曲 → 上一首 → 下一首”之间来回闪。
 *
 * 这里只做失败收尾：撤掉坏源、清缓冲、记录可重试的现场，然后按队列前进。
 * 连续失败最多跳 3 首，第 4 次停在失败曲上，避免整个队列无源时无限打转。
 */
import { errorText } from './errorText.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/** @typedef {{
 *   audio: HTMLAudioElement,
 *   crossfadeGhost: { fadeOut?: (durationMs: number) => void } | null,
 *   bufferingRef: { current: boolean },
 *   setIsBuffering: (value: boolean) => void,
 *   setIsPlaying: (value: boolean) => void,
 *   valid: () => boolean,
 *   cancelAudioFade: (audio: HTMLAudioElement) => void,
 *   failedTrackRef: { current: FailedTrack | null },
 *   track: Track,
 *   index: number,
 *   lastErr: unknown,
 *   setPlayErr: (value: string) => void,
 *   autoSkipChainRef?: { current: number } | null,
 *   playlistRef: { current: Track[] | null },
 *   nextTrackRef?: { current: ((options?: { natural?: boolean, autoSkip?: boolean }) => void) | null } | null,
 * }} FailureArgs */

/** 连续自动跳过的上限：到顶后停在失败曲，把“重试”交给用户。 */
const MAX_AUTO_SKIP = 3

/** @param {FailureArgs} args */
export function handlePlayFailure({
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
}) {
  // 失败曲的影子必须立刻收掉，否则它会继续把旧歌尾巴放完。
  cancelAudioFade(audio)
  crossfadeGhost?.fadeOut?.(0)
  bufferingRef.current = false
  setIsBuffering(false)
  // 坏源必须撤掉：留着它，togglePlay / 重试会反复撞同一个地址。
  try {
    audio.removeAttribute('src')
    audio.load()
  } catch (_) {}
  // 期间用户已经点了别的歌：本次失败属于旧 attempt，不能改写新曲的失败引用与提示。
  if (!valid()) return
  setIsPlaying(false)
  failedTrackRef.current = { track, index }
  setPlayErr('播放失败：' + errorText(lastErr, '音频加载失败'))

  const chainRef = autoSkipChainRef
  const canSkip = (playlistRef.current?.length || 0) > 1
  if (!canSkip || !chainRef) return
  if (chainRef.current >= MAX_AUTO_SKIP) {
    // 整队列都没源时不能无限跳；重置计数，等下一次用户主动播放再重新给机会。
    chainRef.current = 0
    return
  }
  chainRef.current += 1
  setTimeout(() => {
    if (!valid()) return
    nextTrackRef?.current?.({ autoSkip: true })
  }, 600)
}
