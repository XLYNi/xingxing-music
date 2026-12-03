import { useCallback, useEffect, useRef, useState } from 'react'

/*
 * 播放条自身的界面状态：播放/缓冲、进度、音量、静音、模式、倍速、睡眠定时、EQ
 * 与队列批量选择。这里只保存“播放条要看/要改”的状态，取流与副作用仍在
 * usePlaybackSession；队列与当前索引仍以 playbackStore 为唯一来源。
 */
/**
 * @typedef {Object} PlaybackUiStateArgs
 * @property {{ current: HTMLAudioElement | null }} audioRef
 * @property {import('../types/models').Track[]} playlist
 */

/** @param {PlaybackUiStateArgs} args */
export default function usePlaybackUiState({ audioRef, playlist }) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.8)
  const volumeRef = useRef(volume)

  // 音量在入口处一次夹紧，避免额外的纠正 effect。滑杆拖动阶段只写 ref/audio，
  // 松手才提交 state。
  const changeVolume = useCallback(
    (/** @type {number} */ value) => {
      const n = Number(value)
      const v = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.8
      volumeRef.current = v
      setVolume(v)
      if (audioRef.current) audioRef.current.volume = v
    },
    [audioRef],
  )

  /*
   * 拖动音量时只写 audio 元素和 ref，不让每个 pointermove 都 setState
   * 触发整棵 App 树重渲染；松手才提交一次状态并落盘。
   */
  const previewVolume = useCallback(
    (/** @type {number} */ value) => {
      if (!Number.isFinite(value)) return
      const n = Math.min(1, Math.max(0, value))
      volumeRef.current = n
      if (audioRef.current) audioRef.current.volume = n
    },
    [audioRef],
  )

  const [muted, setMuted] = useState(false)
  // 键盘改音量时给读屏播一句“音量 65%”（滑杆本身有 aria-valuetext，但 ↑↓ 是全局
  // 快捷键，焦点不在滑杆上，读屏拿不到任何反馈）。
  const [volHint, setVolHint] = useState('')
  // 播放模式四态（唯一真相源）：order 顺序播完即停 | loop 列表循环 | single 单曲循环 | shuffle 随机。
  const [playMode, setPlayMode] = useState('order')
  const [playbackRate, setPlaybackRate] = useState(1)

  // 倍速在滑杆入口夹到 0.5–2.0；续播值已在 usePlaybackRestore 中夹紧。
  const changePlaybackRate = useCallback((/** @type {number} */ value) => {
    const v = Number(value)
    setPlaybackRate(Number.isFinite(v) ? Math.min(2, Math.max(0.5, v)) : 1)
  }, [])

  const [sleepMinutes, setSleepMinutes] = useState(0) // 睡眠定时：0=关闭，>0=分钟
  const sleepEndRef = useRef(0)
  const [eqOn, setEqOn] = useState(false)
  const [eqBands, setEqBands] = useState({ low: 0, mid: 0, high: 0 })
  const audioGraphRef = useRef(null)
  // EQ 拆线后重建 audio 元素，解除 Web Audio 永久接管。
  const [audioEpoch, setAudioEpoch] = useState(0)

  // 队列批量选择按“实例下标”存储：队列增删后只裁掉越界下标，不静默退出批量管理；
  // 否则用户刚选好就被一次插入打断。删除导致的前移由播放内核按被删下标重映射。
  const [queueSelectMode, setQueueSelectMode] = useState(false)
  const [queueSelected, setQueueSelected] = useState(new Set())
  useEffect(() => {
    setQueueSelected((prev) => {
      if (!prev.size) return prev
      const next = new Set([...prev].filter((i) => Number.isInteger(i) && i >= 0 && i < playlist.length))
      return next.size === prev.size ? prev : next
    })
  }, [playlist])

  return {
    isPlaying,
    setIsPlaying,
    isBuffering,
    setIsBuffering,
    duration,
    setDuration,
    volume,
    setVolume,
    volumeRef,
    changeVolume,
    previewVolume,
    muted,
    setMuted,
    volHint,
    setVolHint,
    playMode,
    setPlayMode,
    playbackRate,
    setPlaybackRate,
    changePlaybackRate,
    sleepMinutes,
    setSleepMinutes,
    sleepEndRef,
    eqOn,
    setEqOn,
    eqBands,
    setEqBands,
    audioGraphRef,
    audioEpoch,
    setAudioEpoch,
    queueSelectMode,
    setQueueSelectMode,
    queueSelected,
    setQueueSelected,
  }
}
