/* 系统集成：托盘 / 媒体键 / 缩略图按钮、托盘标题同步、Windows SMTC（Media Session）。
   拆分第 11 步，从 App.jsx 镜像搬迁——逻辑一字未改。 */
import { useEffect, useRef } from 'react'
import { ElectronAPI, artType } from '../lib/trackUtils.js'

export default function useSystemMedia({ audioRef, isPlaying, current, togglePlay, nextTrack, prevTrack, setIsPlaying }) {
  // ---------- 系统集成：托盘/媒体键/缩略图按钮 → 渲染层控制 ----------
  useEffect(() => {
    const api = ElectronAPI()
    if (!api?.onMediaCommand) return
    const off = api.onMediaCommand((action) => {
      if (action === 'toggle') togglePlay()
      else if (action === 'next') nextTrack()
      else if (action === 'prev') prevTrack()
      else if (action === 'pause' && audioRef.current && !audioRef.current.paused) { audioRef.current.pause(); setIsPlaying(false) }
    })
    return off
  }, [togglePlay, nextTrack, prevTrack, audioRef, setIsPlaying])

  // 同步播放态/标题给主进程，用于托盘菜单与缩略图按钮的文案
  useEffect(() => {
    ElectronAPI()?.sendMediaState?.({ playing: isPlaying, title: current?.title || '', artist: current?.artist || '' })
  }, [isPlaying, current])

  // Windows SMTC / 系统媒体控件：用 Media Session API 暴露元数据与操作，锁屏/通知中心显示"正在播放"
  // 拆成两段 effect：元数据随曲目/播放态变，动作处理器只注册一次（卸载时才摘掉）。
  // 合成一段会让"每次 isPlaying 变化"都先清空再重挂处理器，系统控件会闪一下失灵。
  const playingRef = useRef(isPlaying)
  playingRef.current = isPlaying
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: current?.title || '星星music',
        artist: current?.artist || '未知歌手',
        album: '星星music',
        artwork: current?.image ? [{ src: current.image, sizes: '512x512', type: artType(current.image) }] : [],
      })
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused'
    } catch (_) {}
  }, [current, isPlaying])
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const handlers = [
      ['play', () => { if (!playingRef.current) togglePlay() }],
      ['pause', () => { if (playingRef.current) togglePlay() }],
      ['previoustrack', () => prevTrack()],
      ['nexttrack', () => nextTrack()],
      ['seekto', (d) => { if (audioRef.current && Number.isFinite(d?.seekTime)) audioRef.current.currentTime = d.seekTime }],
    ]
    handlers.forEach(([a, h]) => { try { navigator.mediaSession.setActionHandler(a, h) } catch (_) {} })
    return () => {
      try { handlers.forEach(([a]) => navigator.mediaSession.setActionHandler(a, null)) } catch (_) {}
    }
  }, [togglePlay, nextTrack, prevTrack, audioRef])


}
