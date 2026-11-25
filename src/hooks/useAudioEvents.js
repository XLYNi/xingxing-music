/* 音频事件与播放状态绑定：progress/meta/ended/pause/play、音量静音倍速应用、睡眠定时。
   拆分第 11 步，从 App.jsx 镜像搬迁——逻辑一字未改。

   保留的关键行为：
   - P1-16 指针在进度条外释放也要复位 seekingRef；
   - N-P1-01 audioEpoch 变化（EQ 拆线重建元素）后必须重新绑定全部监听；
   - P1-10 单曲循环 play() 可能被音频焦点抢占 reject，必须 catch。 */
import { useEffect } from 'react'

export default function useAudioEvents({
  audioRef, seekingRef, sleepEndRef,
  volume, muted, playbackRate, sleepMinutes, audioEpoch,
  repeat, playMode, nextTrack,
  setIsPlaying, setCurrentTime, setDuration, setSleepLeft, setSleepMinutes,
}) {
  // ---------- 音频事件 ----------
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const onTime = () => { if (!seekingRef.current) setCurrentTime(audio.currentTime) }
    const onMeta = () => setDuration(audio.duration || 0)
    // P1-10：单曲循环时 play() 可能被音频焦点抢占而 reject，加 catch 防止未处理 Promise
    // 四态：single 重播当前；order 自然播完到末尾即停（nextTrack 内判断）；loop/shuffle 自动下一首。
    const onEnd = () => {
      if (repeat) { audio.currentTime = 0; audio.play().catch(() => {}) }
      else nextTrack({ natural: true })
    }
    const onPause = () => setIsPlaying(false)
    const onPlay = () => setIsPlaying(true)
    // P1-16：指针在进度条之外释放时也要复位 seeking 标志，避免进度永久停更
    const onWinUp = () => { seekingRef.current = false }
    audio.addEventListener('timeupdate', onTime)
    audio.addEventListener('loadedmetadata', onMeta)
    audio.addEventListener('ended', onEnd)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('play', onPlay)
    window.addEventListener('pointerup', onWinUp)
    return () => {
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onMeta)
      audio.removeEventListener('ended', onEnd)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('play', onPlay)
      window.removeEventListener('pointerup', onWinUp)
    }
  // N-P1-01：audioEpoch 变化时元素被重建，必须重新绑定事件
  }, [nextTrack, repeat, audioEpoch, audioRef, seekingRef, setCurrentTime, setDuration, setIsPlaying])


  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume }, [volume, audioEpoch, audioRef])
  useEffect(() => { if (audioRef.current) audioRef.current.muted = muted }, [muted, audioEpoch, audioRef])
  // U15 倍速：直接作用于 audio 元素，切换音源不丢失
  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = playbackRate }, [playbackRate, audioEpoch, audioRef])

  // U15 睡眠定时：到点暂停并清零，倒计时每秒刷新
  useEffect(() => {
    if (!sleepMinutes) { setSleepLeft(0); return }
    sleepEndRef.current = Date.now() + sleepMinutes * 60 * 1000
    const tick = () => {
      const left = Math.max(0, Math.ceil((sleepEndRef.current - Date.now()) / 1000))
      setSleepLeft(left)
      if (left <= 0) {
        if (audioRef.current) { audioRef.current.pause(); setIsPlaying(false) }
        setSleepMinutes(0)
      }
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [sleepMinutes, audioRef, setIsPlaying, setSleepLeft, setSleepMinutes, sleepEndRef])


}
