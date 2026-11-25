/* 均衡器：三段 BiquadFilter 接线 / 增益 / 拆线重建。
   拆分第 9 步，从 App.jsx 镜像搬迁——逻辑一字未改。

   要点（原注释保留）：createMediaElementSource 会永久接管 audio 元素，
   disconnect 也回不到原生输出，所以关闭 EQ 或切到在线源时必须销毁图，
   并用 key 重建一个全新的 <audio>。 */
import { useRef, useCallback } from 'react'
import { flushSync } from 'react-dom'

export default function useEqualizer({
  audioRef, audioGraphRef, current,
  setEqBands, setEqOn, setPlayErr, setToast, setAudioEpoch,
}) {
  // U15 均衡器：Web Audio 三段（低/中/高）BiquadFilter。
  // 只有本地文件（同源、local-audio://）才接线——在线 CDN 音源多为跨域无 CORS 头，
  // createMediaElementSource 接管后会因污染输出静音，故在线源仅提供开关提示、不实际接线。
  // 注：分频点（200/1000/4000）在建图时设置（见 toggleEq），原先这里还有个挂载时跑的
  // effect，但那一刻 graph 必然为 null，属于永远空跑的代码，已移除。

  const eqGains = useRef({ low: 0, mid: 0, high: 0 })
  const eqEnabledRef = useRef(false)
  const setEqGain = (band, value) => {
    eqGains.current[band] = value
    setEqBands((b) => ({ ...b, [band]: value }))
    const g = audioGraphRef.current
    if (g && eqEnabledRef.current) g[band].gain.value = value
  }
  // N-P1-01：createMediaElementSource 会永久接管 audio 元素，disconnect 也回不到原生输出，
  // 因此关闭 EQ / 切到在线源时必须销毁图并用 key 重建一个全新的 <audio> 元素。
  // restore=true 时把当前本地曲目在新元素上无损续播（进度/音量/倍速）。
  const teardownEq = useCallback((restore) => {
    const g = audioGraphRef.current
    if (!g) { eqEnabledRef.current = false; return }
    try {
      g.src.disconnect(); g.low.disconnect(); g.mid.disconnect(); g.high.disconnect()
      g.ctx.close?.()
    } catch (_) {}
    audioGraphRef.current = null
    const wasOn = eqEnabledRef.current
    eqEnabledRef.current = false
    if (wasOn) setEqOn(false)
    const old = audioRef.current
    const prev = restore && old ? {
      src: old.src, time: old.currentTime, paused: old.paused,
      rate: old.playbackRate, volume: old.volume, muted: old.muted,
    } : null
    // 同步重建元素，保证紧接着的 play() 拿到的是未接管的全新 audio
    flushSync(() => setAudioEpoch((e) => e + 1))
    const fresh = audioRef.current
    if (fresh && prev && prev.src) {
      fresh.volume = prev.volume; fresh.muted = prev.muted; fresh.playbackRate = prev.rate
      fresh.src = prev.src
      const restoreMeta = () => {
        fresh.removeEventListener('loadedmetadata', restoreMeta)
        try { fresh.currentTime = prev.time } catch (_) {}
        if (!prev.paused) fresh.play().catch(() => {})
      }
      fresh.addEventListener('loadedmetadata', restoreMeta)
    }
  }, [audioGraphRef, audioRef, setAudioEpoch, setEqOn])
  const toggleEq = () => {
    const audio = audioRef.current
    if (!audio) return
    if (!eqEnabledRef.current) {
      // 仅本地音源可安全接入；在线音源跨域会静音
      if (current?.source !== 'local') {
        setToast({ text: '均衡器仅对本地音乐生效' })
        return
      }
      try {
        if (!audioGraphRef.current) {
          const AC = window.AudioContext || window.webkitAudioContext
          if (!AC) { setToast({ text: '当前环境不支持均衡器' }); return }
          const ctx = new AC()
          const src = ctx.createMediaElementSource(audio)
          const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 200
          const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 0.8
          const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 4000
          low.gain.value = eqGains.current.low; mid.gain.value = eqGains.current.mid; high.gain.value = eqGains.current.high
          src.connect(low); low.connect(mid); mid.connect(high); high.connect(ctx.destination)
          audioGraphRef.current = { ctx, src, low, mid, high }
        }
        audioGraphRef.current.ctx.resume?.()
        eqEnabledRef.current = true
        setEqOn(true)
        setPlayErr('')
      } catch (_) { setPlayErr('均衡器初始化失败') }
    } else {
      // N-P1-01：不是把增益归零（治标），而是彻底拆线并重建无接管的元素
      teardownEq(true)
    }
  }


  return { teardownEq, toggleEq, setEqGain }
}
