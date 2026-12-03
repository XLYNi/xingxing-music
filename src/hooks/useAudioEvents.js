/*
 * 音频事件与播放状态绑定：progress / loadedmetadata / ended / pause / play，
 * 音量、静音与倍速应用，以及睡眠定时。
 *
 * 关键行为：
 * - 指针在进度条外释放时也要复位 seekingRef；
 * - audioEpoch 变化（均衡器拆线重建 audio 元素）后重新绑定全部监听；
 * - 单曲循环的 play 可能被音频焦点抢占而 reject，必须 catch。
 */
import { useEffect, useRef } from 'react'
import { syncCrossfadeMuted } from '../lib/crossfade.js'
import { cancelAudioFade } from '../lib/audioFade.js'
import { errorText } from '../lib/errorText.js'

/** @typedef {import('../types/settings').ToastMessage} ToastMessage */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/**
 * @typedef {{
 *   audioRef: import('react').RefObject<HTMLAudioElement | null>,
 *   bufferingRef: import('react').MutableRefObject<boolean>,
 *   seekingRef: import('react').MutableRefObject<boolean>,
 *   sleepEndRef: import('react').MutableRefObject<number>,
 *   volume: number,
 *   muted: boolean,
 *   playbackRate: number,
 *   sleepMinutes: number,
 *   audioEpoch: number,
 *   repeat: boolean,
 *   playMode: string,
 *   nextTrack: (options?: { natural?: boolean }) => void,
 *   setIsPlaying: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setCurrentTime: (value: number) => void,
 *   setDuration: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setSleepMinutes: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setIsBuffering: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setPlayErr: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setToast: import('react').Dispatch<import('react').SetStateAction<ToastMessage | null>>,
 *   failedTrackRef: import('react').MutableRefObject<FailedTrack | null>,
 *   currentTrack: Track | null,
 *   currentIndex: number,
 * }} AudioEventsArgs
 */

/** @param {AudioEventsArgs} args */
export default function useAudioEvents({
  audioRef,
  bufferingRef,
  seekingRef,
  sleepEndRef,
  volume,
  muted,
  playbackRate,
  sleepMinutes,
  audioEpoch,
  repeat,
  playMode,
  nextTrack,
  setIsPlaying,
  setCurrentTime,
  setDuration,
  setSleepMinutes,
  setIsBuffering,
  setPlayErr,
  setToast,
  failedTrackRef,
  currentTrack,
  currentIndex,
}) {
  // 中途错误要把“当前曲目 + 进度”记给重试按钮；用 ref 避免每次切歌重挂音频监听。
  const currentRef = useRef(
    /** @type {{ track: Track | null, index: number }} */ ({ track: null, index: -1 }),
  )
  useEffect(() => {
    currentRef.current = { track: currentTrack || null, index: currentIndex ?? -1 }
  }, [currentTrack, currentIndex])
  // ended 监听不能随 nextTrack 身份重挂；当前回调/模式放 ref，监听保持稳定。
  const endRef = useRef({ repeat, playMode, nextTrack })
  useEffect(() => {
    endRef.current = { repeat, playMode, nextTrack }
  }, [repeat, playMode, nextTrack])
  // ---------- 音频事件 ----------
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    // 事件可能来自已被 audioEpoch 重建替换掉的旧 <audio>
    // 所有回调先确认元素仍是当前元素，避免旧源的 pause/ended 污染新播放。
    const isCurrent = () => audioRef.current === audio
    const onTime = () => {
      if (!isCurrent()) return
      if (!seekingRef.current) setCurrentTime(audio.currentTime)
    }
    const onMeta = () => {
      if (!isCurrent()) return
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0)
    }
    // 单曲循环时 play 可能被音频焦点抢占而 reject，加 catch 防止未处理 Promise
    // 四态：single 重播当前；order 自然播完到末尾即停（nextTrack 内判断）；loop/shuffle 自动下一首。
    const onEnd = () => {
      if (!isCurrent()) return
      const latest = endRef.current
      if (latest.repeat) {
        audio.currentTime = 0
        // 新一轮重播先清掉上一轮的错误，否则成功重播后界面仍挂着红字。
        setPlayErr?.('')
        // 单曲循环重播失败不能静默：否则 UI 还停在“播放中”，用户以为卡死。
        audio.play().catch((e) => {
          setIsPlaying(false)
          setIsBuffering?.(false)
          const at = currentRef.current
          if (failedTrackRef && at.track) {
            failedTrackRef.current = { track: at.track, index: at.index, time: 0 }
          }
          setPlayErr?.('播放失败：' + errorText(e, '单曲循环重播失败'))
        })
      } else latest.nextTrack?.({ natural: true })
    }
    const onPause = () => {
      if (!isCurrent()) return
      setIsPlaying(false)
    }
    // onPlay 不清 playErr：回滚/重试期间旧错误不能被一次 play 事件抹掉
    // 新一次起播会在 play 开始时主动清错误。
    const onPlay = () => {
      if (!isCurrent()) return
      setIsPlaying(true)
      setIsBuffering?.(false)
    }
    // error / waiting / stalled 是 MediaError 的真实出口。缺少监听时，
    // 网络断流或解码失败会让界面一直停在「缓冲中」，也不告诉用户原因。
    const onWaiting = () => {
      if (!isCurrent()) return
      if (!audio.paused) setIsBuffering?.(true)
    }
    const onStalled = () => {
      if (!isCurrent()) return
      if (!audio.paused) setIsBuffering?.(true)
    }
    const onCanPlay = () => {
      if (!isCurrent()) return
      setIsBuffering?.(false)
    }
    const onError = () => {
      if (!isCurrent()) return
      // 删除当前曲/清空队列会先移除 src 再 load；部分浏览器会为此补发一次
      // error 事件，不能把它当成“播放失败”错误态。
      if (!audio.getAttribute('src') || !audio.error) return
      // 内核正在自动重试时，单次坏源的 error 不代表最终失败
      // 交给内核在全部尝试结束后统一报错，避免用户看到一闪而过的“播放失败”。
      if (bufferingRef?.current) return
      setIsBuffering?.(false)
      setIsPlaying(false)
      const at = currentRef.current
      if (failedTrackRef && at.track) {
        failedTrackRef.current = { track: at.track, index: at.index, time: audio.currentTime || 0 }
      }
      const code = audio.error?.code
      const msg =
        code === 1
          ? '播放被中止'
          : code === 2
            ? '网络错误，音频加载失败'
            : code === 3
              ? '音频解码失败'
              : code === 4
                ? '音频格式不支持或音源失效'
                : '音频加载失败'
      setPlayErr?.('播放失败：' + msg)
    }
    // 指针在进度条之外释放时也要复位 seeking 标志，避免进度永久停更
    const onWinUp = () => {
      seekingRef.current = false
    }
    audio.addEventListener('timeupdate', onTime)
    audio.addEventListener('loadedmetadata', onMeta)
    audio.addEventListener('ended', onEnd)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('waiting', onWaiting)
    audio.addEventListener('stalled', onStalled)
    audio.addEventListener('canplay', onCanPlay)
    audio.addEventListener('error', onError)
    window.addEventListener('pointerup', onWinUp)
    return () => {
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onMeta)
      audio.removeEventListener('ended', onEnd)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('waiting', onWaiting)
      audio.removeEventListener('stalled', onStalled)
      audio.removeEventListener('canplay', onCanPlay)
      audio.removeEventListener('error', onError)
      window.removeEventListener('pointerup', onWinUp)
    }
    // audioEpoch 变化时元素被重建，必须重新绑定事件
  }, [
    audioEpoch,
    audioRef,
    bufferingRef,
    seekingRef,
    setCurrentTime,
    setDuration,
    setIsPlaying,
    setIsBuffering,
    setPlayErr,
    failedTrackRef,
  ])

  useEffect(() => {
    if (audioRef.current) {
      cancelAudioFade(audioRef.current)
      audioRef.current.volume = volume
    }
  }, [volume, audioEpoch, audioRef])
  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted
    syncCrossfadeMuted(audioRef.current, muted)
  }, [muted, audioEpoch, audioRef])
  // 倍速：直接作用于 audio 元素，切换音源不丢失
  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = playbackRate
  }, [playbackRate, audioEpoch, audioRef])

  // 睡眠定时：到点暂停并清零；秒级倒计时只在 SleepCountdown 内刷新，
  // 避免 App 每秒重渲染。
  useEffect(() => {
    if (!sleepMinutes) {
      sleepEndRef.current = 0
      return
    }
    sleepEndRef.current = Date.now() + sleepMinutes * 60 * 1000
    let ended = false
    const tick = () => {
      const left = Math.max(0, Math.ceil((sleepEndRef.current - Date.now()) / 1000))
      if (left <= 0) {
        if (ended) return
        ended = true
        sleepEndRef.current = 0
        if (audioRef.current) {
          audioRef.current.pause()
          setIsPlaying(false)
        }
        setToast?.({ text: '睡眠定时结束，已暂停播放' })
        setSleepMinutes(0)
      }
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [sleepMinutes, audioRef, setIsPlaying, setSleepMinutes, sleepEndRef, setToast])
}
