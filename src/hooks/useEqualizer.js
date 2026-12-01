/*
 * 均衡器：三段 BiquadFilter 的接线、增益与拆线重建。
 *
 * createMediaElementSource 会永久接管 audio 元素，disconnect 也无法回到原生输出，
 * 因此关闭 EQ 或切换到在线源时必须销毁音频图，并用 key 重建新的 <audio>。
 */
import { useRef, useCallback } from 'react'
import { flushSync } from 'react-dom'

export default function useEqualizer({
  audioRef,
  audioGraphRef,
  current,
  setEqBands,
  setEqOn,
  setPlayErr,
  setToast,
  setAudioEpoch,
}) {
  // 均衡器：Web Audio 三段（低/中/高）BiquadFilter。
  // 只对本地文件（同源、local-audio://）接线。在线 CDN 音源多无 CORS 头，
  // createMediaElementSource 接管后会因画布污染而静音，因此在线源只提供开关提示。
  // 分频点（200/1000/4000）在建图时设置，见 toggleEq。

  const eqGains = useRef({ low: 0, mid: 0, high: 0 })
  const eqEnabledRef = useRef(false)
  const setEqGain = (band, value) => {
    // 只接受低/中/高三个频段，增益夹在 UI 的 ±12dB 内
    // 非法值会让 BiquadFilter 抛 IndexSizeError，NaN 还会把整条音频链静音。
    if (band !== 'low' && band !== 'mid' && band !== 'high') return
    const n = Number(value)
    const v = Number.isFinite(n) ? Math.max(-12, Math.min(12, n)) : 0
    eqGains.current[band] = v
    setEqBands((b) => ({ ...b, [band]: v }))
    const g = audioGraphRef.current
    if (g && eqEnabledRef.current && g[band]) g[band].gain.value = v
  }
  // createMediaElementSource 会永久接管 audio 元素，disconnect 也回不到原生输出，因此关闭 EQ / 切到在线源时必须销毁图并用 key 重建一个全新的 <audio>
  // 元素。
  // restore=true 时把当前本地曲目在新元素上无损续播（进度/音量/倍速）。
  const teardownEq = useCallback(
    (restore) => {
      const g = audioGraphRef.current
      if (!g) {
        eqEnabledRef.current = false
        setEqOn(false)
        return
      }
      try {
        g.src?.disconnect()
        g.low?.disconnect()
        g.mid?.disconnect()
        g.high?.disconnect()
        const closing = g.ctx?.close?.()
        // close 是异步的；未接 rejection 时，重复 teardown 会冒 unhandledrejection。
        // 这里保留同步重建（play 紧接着要拿到新 audio），但把关闭失败显式记录。
        if (closing && typeof closing.then === 'function') {
          closing.then(
            () => {},
            (err) =>
              console.warn('[星星Music] AudioContext 关闭失败:', err && err.message ? err.message : err),
          )
        }
      } catch (err) {
        console.warn('[星星Music] 均衡器拆线失败:', err && err.message ? err.message : err)
      }
      audioGraphRef.current = null
      const wasOn = eqEnabledRef.current
      eqEnabledRef.current = false
      if (wasOn) setEqOn(false)
      const old = audioRef.current
      const prev =
        restore && old
          ? {
              src: old.src,
              time: old.currentTime,
              paused: old.paused,
              rate: old.playbackRate,
              volume: old.volume,
              muted: old.muted,
            }
          : null
      // 同步重建元素，保证紧接着的 play 拿到的是未接管的全新 audio
      flushSync(() => setAudioEpoch((e) => e + 1))
      const fresh = audioRef.current
      if (fresh && prev && prev.src) {
        fresh.volume = prev.volume
        fresh.muted = prev.muted
        fresh.playbackRate = prev.rate
        fresh.src = prev.src
        const restoreMeta = () => {
          cleanup()
          // 这个监听是 teardown 时挂的；如果紧接着 play 把 fresh 的 src 换成了新曲，旧进度绝不能套到新曲上（EQ 重建串曲的根因）。
          if (fresh.src !== prev.src) return
          try {
            fresh.currentTime = prev.time
          } catch (_) {}
          if (!prev.paused) fresh.play().catch(() => {})
        }
        // 加载失败/超时也要摘监听，不能在元素上永久残留。
        const cleanup = () => {
          if (timer) {
            clearTimeout(timer)
            timer = 0
          }
          fresh.removeEventListener('loadedmetadata', restoreMeta)
          fresh.removeEventListener('error', cleanup)
          fresh.removeEventListener('emptied', cleanup)
        }
        let timer = setTimeout(cleanup, 5000)
        fresh.addEventListener('loadedmetadata', restoreMeta)
        fresh.addEventListener('error', cleanup)
        // 紧接着的 play 换 src 时，<audio> 会发 emptied；不必等 5 秒超时再摘监听。
        fresh.addEventListener('emptied', cleanup)
      }
    },
    [audioGraphRef, audioRef, setAudioEpoch, setEqOn],
  )
  const toggleEq = async () => {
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
          if (!AC) {
            setToast({ text: '当前环境不支持均衡器' })
            return
          }
          const ctx = new AC()
          // createMediaElementSource 已经永久接管元素；先把 src 放进 graph，后面任一步失败都能走 teardownEq 重建元素，而不是永久静音。
          const src = ctx.createMediaElementSource(audio)
          audioGraphRef.current = { ctx, src, low: null, mid: null, high: null }
          const g = audioGraphRef.current
          const low = ctx.createBiquadFilter()
          low.type = 'lowshelf'
          low.frequency.value = 200
          const mid = ctx.createBiquadFilter()
          mid.type = 'peaking'
          mid.frequency.value = 1000
          mid.Q.value = 0.8
          const high = ctx.createBiquadFilter()
          high.type = 'highshelf'
          high.frequency.value = 4000
          low.gain.value = eqGains.current.low
          mid.gain.value = eqGains.current.mid
          high.gain.value = eqGains.current.high
          g.low = low
          g.mid = mid
          g.high = high
          src.connect(low)
          low.connect(mid)
          mid.connect(high)
          high.connect(ctx.destination)
        }
        const graph = audioGraphRef.current
        if (graph?.ctx?.state === 'suspended') await graph.ctx.resume()
        eqEnabledRef.current = true
        setEqOn(true)
        setPlayErr('')
      } catch (e) {
        // 建图失败：重建无接管元素并恢复当前本地曲，避免永久静音。
        teardownEq(true)
        setEqOn(false)
        setPlayErr('均衡器初始化失败：' + (e?.message || '音频上下文不可用'))
      }
    } else {
      // 不是把增益归零（治标），而是彻底拆线并重建无接管的元素
      teardownEq(true)
    }
  }

  return { teardownEq, toggleEq, setEqGain }
}
