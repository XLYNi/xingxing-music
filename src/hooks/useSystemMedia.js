/* 系统集成：托盘、媒体键、缩略图按钮、托盘标题同步与 Windows SMTC（Media Session）。 */
import { useEffect, useRef } from 'react'
import { ElectronAPI, artType, TRANSPARENT_PIXEL } from '../lib/trackUtils.js'

/** @typedef {import('../types/models').Track} Track */

/**
 * @typedef {Object} SystemMediaOptions
 * @property {import('react').RefObject<HTMLAudioElement | null>} audioRef
 * @property {number} audioEpoch
 * @property {boolean} isPlaying
 * @property {Track | null} [current]
 * @property {() => void} togglePlay
 * @property {() => void} nextTrack
 * @property {() => void} prevTrack
 * @property {(value: boolean) => void} setIsPlaying
 */

/** @param {SystemMediaOptions} props */
export default function useSystemMedia({
  audioRef,
  audioEpoch,
  isPlaying,
  current,
  togglePlay,
  nextTrack,
  prevTrack,
  setIsPlaying,
}) {
  // ---------- 系统集成：托盘/媒体键/缩略图按钮 → 渲染层控制 ----------
  // 主进程媒体命令监听只注册一次；动作函数放 ref，避免 play/next 身份变化时摘挂丢键。
  const commandsRef = useRef(
    /** @type {{ togglePlay?: () => void, nextTrack?: () => void, prevTrack?: () => void }} */ ({}),
  )
  useEffect(() => {
    commandsRef.current = { togglePlay, nextTrack, prevTrack }
  }, [togglePlay, nextTrack, prevTrack])
  useEffect(() => {
    const api = ElectronAPI()
    if (!api?.onMediaCommand) return
    const off = api.onMediaCommand((/** @type {string} */ action) => {
      const cmds = commandsRef.current
      if (action === 'toggle') cmds.togglePlay?.()
      else if (action === 'next') cmds.nextTrack?.()
      else if (action === 'prev') cmds.prevTrack?.()
      else if (action === 'pause' && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause()
        setIsPlaying(false)
      }
    })
    return off
  }, [audioRef, setIsPlaying])

  // 同步播放态/标题给主进程，用于托盘菜单与缩略图按钮的文案
  useEffect(() => {
    ElectronAPI()?.sendMediaState?.({
      playing: isPlaying,
      title: current?.title || '',
      artist: current?.artist || '',
    })
  }, [isPlaying, current])

  // Windows SMTC / 系统媒体控件：用 Media Session API 暴露元数据与操作，锁屏/通知中心显示"正在播放"
  // 拆成两段 effect：元数据随曲目/播放态变，动作处理器只注册一次（卸载时才摘掉）。
  // 合成一段会让"每次 isPlaying 变化"都先清空再重挂处理器，系统控件会闪一下失灵。
  const playingRef = useRef(isPlaying)
  // 不在渲染期写 ref；用 effect 同步最新播放态。
  useEffect(() => {
    playingRef.current = isPlaying
  }, [isPlaying])
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    let cancelled = false
    const publish = (/** @type {string | null | undefined} */ artworkSrc) => {
      if (cancelled) return
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: current?.title || '星星Music',
          artist: current?.artist || '未知歌手',
          album: '星星Music',
          // 不伪造固定尺寸，交给系统读取图片实际尺寸。
          artwork: artworkSrc ? [{ src: artworkSrc, type: artType(artworkSrc) }] : [],
        })
      } catch (_) {}
    }
    const src = current?.image
    // 远端封面先由主进程取回成 data URL：系统媒体面板不应直接向第三方 CDN 发请求
    if (src && /^https?:/i.test(src)) {
      Promise.resolve(ElectronAPI()?.imageDataUrl?.(src))
        .then((data) => {
          publish(data || src)
        })
        // 代理失败不能把第三方 CDN 地址直接交给系统媒体面板
        // 用本地透明占位，宁可没有封面也不泄露一次跨域请求。
        .catch(() => publish(TRANSPARENT_PIXEL))
    } else {
      publish(src)
    }
    return () => {
      cancelled = true
    }
  }, [current])
  // 播放态单独同步，避免 isPlaying 每次变化都重新拉取封面。
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused'
  }, [isPlaying])
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    /** @type {Array<[MediaSessionAction, MediaSessionActionHandler]>} */
    const handlers = [
      [
        'play',
        () => {
          if (!playingRef.current) commandsRef.current.togglePlay?.()
        },
      ],
      [
        'pause',
        () => {
          if (playingRef.current) commandsRef.current.togglePlay?.()
        },
      ],
      ['previoustrack', () => commandsRef.current.prevTrack?.()],
      ['nexttrack', () => commandsRef.current.nextTrack?.()],
      [
        'seekbackward',
        (d) => {
          if (audioRef.current) {
            const a = audioRef.current
            const raw = Number(d?.seekOffset)
            const delta = Number.isFinite(raw) && raw > 0 ? raw : 10
            const max = Number.isFinite(a.duration) ? Math.max(0, a.duration) : Number.POSITIVE_INFINITY
            a.currentTime = Math.max(0, Math.min(max, a.currentTime - delta))
          }
        },
      ],
      [
        'seekforward',
        (d) => {
          if (audioRef.current) {
            const a = audioRef.current
            const raw = Number(d?.seekOffset)
            const delta = Number.isFinite(raw) && raw > 0 ? raw : 10
            const max = Number.isFinite(a.duration) ? Math.max(0, a.duration) : Number.POSITIVE_INFINITY
            a.currentTime = Math.max(0, Math.min(max, a.currentTime + delta))
          }
        },
      ],
      [
        'seekto',
        (d) => {
          if (audioRef.current && Number.isFinite(d?.seekTime)) {
            const a = audioRef.current
            const target = Math.max(0, Number(d.seekTime))
            const max = Number.isFinite(a.duration) ? Math.max(0, a.duration) : target
            a.currentTime = Math.min(max, target)
          }
        },
      ],
    ]
    handlers.forEach(([a, h]) => {
      try {
        navigator.mediaSession.setActionHandler(a, h)
      } catch (_) {}
    })
    return () => {
      try {
        handlers.forEach(([a]) => navigator.mediaSession.setActionHandler(a, null))
      } catch (_) {}
    }
  }, [audioRef])

  // 系统进度条：每 1 秒同步一次播放位置，让锁屏与通知中心的进度保持更新。
  useEffect(() => {
    const audio = audioRef.current
    if (!audio || typeof navigator === 'undefined' || !navigator.mediaSession?.setPositionState) return
    let last = 0
    const sync = (/** @type {boolean} */ force) => {
      const now = performance.now()
      if (!force && now - last < 950) return
      last = now
      try {
        const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
        if (!duration) return
        navigator.mediaSession.setPositionState({
          duration,
          position: Math.min(duration, Math.max(0, audio.currentTime || 0)),
          playbackRate: Number.isFinite(audio.playbackRate) ? audio.playbackRate : 1,
        })
      } catch (_) {}
    }
    const onRateChange = () => sync(true)
    const onTimeTick = () => sync(false)
    sync(true)
    audio.addEventListener('timeupdate', onTimeTick)
    audio.addEventListener('seeked', onTimeTick)
    // 倍速变化要立即刷新 positionState，否则系统进度条会按旧速率插值。
    audio.addEventListener('ratechange', onRateChange)
    return () => {
      audio.removeEventListener('timeupdate', onTimeTick)
      audio.removeEventListener('seeked', onTimeTick)
      audio.removeEventListener('ratechange', onRateChange)
    }
  }, [audioRef, current, audioEpoch])
}
