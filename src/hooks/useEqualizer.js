/*
 * 均衡器：三段 BiquadFilter 的接线、增益与拆线重建。
 *
 * createMediaElementSource 会永久接管 audio 元素，disconnect 也无法回到原生输出，
 * 因此关闭 EQ 或遇到不支持 CORS 的在线源时必须销毁音频图，并用 key 重建新的 <audio>。
 */
import { useRef, useCallback } from 'react'
import { flushSync } from 'react-dom'
import { canUseWebAudio } from '../lib/mediaCors.js'

/** @typedef {{ low: number, mid: number, high: number }} EqBands */
/** @typedef {'low' | 'mid' | 'high'} EqBand */
/** @typedef {import('../types/settings').ToastMessage} ToastMessage */
/** @typedef {{ ctx: AudioContext, src: MediaElementAudioSourceNode, low: BiquadFilterNode | null, mid: BiquadFilterNode | null, high: BiquadFilterNode | null }} AudioGraph */
/**
 * @typedef {{
 *   audioRef: import('react').RefObject<HTMLAudioElement | null>,
 *   audioGraphRef: import('react').MutableRefObject<AudioGraph | null>,
 *   setEqBands: import('react').Dispatch<import('react').SetStateAction<EqBands>>,
 *   setEqOn: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setPlayErr: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setToast: import('react').Dispatch<import('react').SetStateAction<ToastMessage | null>>,
 *   setAudioEpoch: import('react').Dispatch<import('react').SetStateAction<number>>,
 * }} EqualizerArgs
 */

/** @param {EqualizerArgs} args */
export default function useEqualizer({
  audioRef,
  audioGraphRef,
  setEqBands,
  setEqOn,
  setPlayErr,
  setToast,
  setAudioEpoch,
}) {
  // 均衡器：Web Audio 三段（低/中/高）BiquadFilter。
  // 本地源直接接管；在线源先由主进程探测 CORS，能带 crossOrigin 重载的才接线，
  // 避免 createMediaElementSource 把无 CORS 的跨域媒体静音。
  // 分频点（200/1000/4000）在建图时设置，见 toggleEq。

  const eqGains = useRef(/** @type {EqBands} */ ({ low: 0, mid: 0, high: 0 }))
  const eqEnabledRef = useRef(false)
  const eqBusyRef = useRef(false)
  /** @param {string} band @param {unknown} value */
  const setEqGain = (band, value) => {
    // 只接受低/中/高三个频段，增益夹在 UI 的 ±12dB 内
    // 非法值会让 BiquadFilter 抛 IndexSizeError，NaN 还会把整条音频链静音。
    if (band !== 'low' && band !== 'mid' && band !== 'high') return
    const n = Number(value)
    const v = Number.isFinite(n) ? Math.max(-12, Math.min(12, n)) : 0
    eqGains.current[band] = v
    setEqBands((/** @type {EqBands} */ b) => ({ ...b, [band]: v }))
    const g = audioGraphRef.current
    const node = g?.[band]
    if (g && eqEnabledRef.current && node) node.gain.value = v
  }
  // createMediaElementSource 会永久接管 audio 元素，disconnect 也回不到原生输出，因此关闭 EQ / 在线源不支持 CORS 时必须销毁图并用 key 重建一个全新的 <audio>
  // 元素。
  // restore=true 时把当前曲目在新元素上无损续播（进度/音量/倍速）。
  /** @type {(restore: boolean) => void} */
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
        Promise.resolve(closing).then(
          () => {},
          (/** @type {unknown} */ err) =>
            console.warn(
              '[星星Music] AudioContext 关闭失败:',
              err instanceof Error ? err.message : String(err),
            ),
        )
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.warn('[星星Music] 均衡器拆线失败:', message)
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
      flushSync(() => setAudioEpoch((/** @type {number} */ e) => e + 1))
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
  // 在线源开启 EQ 时，媒体元素必须带 crossOrigin=anonymous 重新加载一次；
  // 否则已经加载的跨域资源仍会被 Web Audio 视为污染源。返回是否原本在播放。
  /** @type {(audio: HTMLAudioElement) => Promise<{ wasPlaying: boolean } | null>} */
  const reloadWithCors = useCallback(async (audio) => {
    const src = audio.currentSrc || audio.src
    if (!src) return null
    const time = Number(audio.currentTime) || 0
    const wasPlaying = !audio.paused
    const ok = await new Promise((resolve) => {
      let settled = false
      let timer = 0
      const cleanup = () => {
        clearTimeout(timer)
        audio.removeEventListener('canplay', onReady)
        audio.removeEventListener('error', onError)
      }
      /** @param {boolean} value */
      const finish = (value) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      }
      const onReady = () => finish(true)
      const onError = () => finish(false)
      try {
        audio.pause()
        audio.crossOrigin = 'anonymous'
        audio.src = src
        audio.load()
        audio.addEventListener('canplay', onReady, { once: true })
        audio.addEventListener('error', onError, { once: true })
        timer = setTimeout(() => finish(false), 6000)
      } catch (_) {
        finish(false)
      }
    })
    if (!ok) {
      // 恢复无 CORS 的普通播放，不能把用户留在暂停/空源状态。
      try {
        audio.removeAttribute('crossorigin')
        audio.src = src
        audio.load()
        const restore = () => {
          try {
            audio.currentTime = time
          } catch (_) {}
          if (wasPlaying) audio.play().catch(() => {})
        }
        if (audio.readyState >= 1) restore()
        else audio.addEventListener('loadedmetadata', restore, { once: true })
      } catch (_) {}
      return null
    }
    try {
      const mediaSec = Number.isFinite(audio.duration) ? audio.duration : 0
      audio.currentTime = mediaSec > 0 ? Math.min(time, Math.max(0, mediaSec - 0.1)) : time
    } catch (_) {}
    return { wasPlaying }
  }, [])

  const toggleEqImpl = async () => {
    const audio = audioRef.current
    if (!audio) return
    if (eqEnabledRef.current) {
      // 不是把增益归零（治标），而是彻底拆线并重建无接管的元素
      teardownEq(true)
      return
    }
    const src = audio.currentSrc || audio.src
    const online = /^https?:/i.test(src)
    const AC =
      window.AudioContext ||
      /** @type {{ webkitAudioContext?: typeof AudioContext }} */ (window).webkitAudioContext
    if (!AC) {
      setToast({ text: '当前环境不支持均衡器' })
      return
    }
    /** @type {AudioContext | null} */
    let ctx = null
    let wasPlaying = !audio.paused
    try {
      // 先把 AudioContext 建起来并 resume：等在线源探测/重载完后，
      // 浏览器可能已经丢掉这次点击的用户激活，再 resume 会被自动播放策略挡住。
      ctx = new AC()
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {})
      if (online) {
        const allowed = await canUseWebAudio(src)
        if (!allowed) {
          await ctx.close().catch(() => {})
          setToast({ text: '该在线音源缺少跨域许可，不能开启均衡器' })
          return
        }
        const reloaded = await reloadWithCors(audio)
        if (!reloaded) {
          await ctx.close().catch(() => {})
          setToast({ text: '切换均衡器失败，已恢复原播放' })
          return
        }
        wasPlaying = reloaded.wasPlaying
      }

      if (!audioGraphRef.current) {
        // createMediaElementSource 已经永久接管元素；先把 src 放进 graph，后面任一步失败都能走 teardownEq 重建元素，而不是永久静音。
        const source = ctx.createMediaElementSource(audio)
        audioGraphRef.current = { ctx, src: source, low: null, mid: null, high: null }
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
        source.connect(low)
        low.connect(mid)
        mid.connect(high)
        high.connect(ctx.destination)
      }
      const graph = audioGraphRef.current
      if (graph?.ctx?.state === 'suspended') await graph.ctx.resume()
      eqEnabledRef.current = true
      setEqOn(true)
      setPlayErr('')
      if (wasPlaying && audio.paused) audio.play().catch(() => {})
    } catch (e) {
      if (!audioGraphRef.current) await ctx?.close?.().catch(() => {})
      // 建图失败：重建无接管元素并恢复当前曲，避免永久静音。
      teardownEq(true)
      setEqOn(false)
      setPlayErr('均衡器初始化失败：' + (e instanceof Error ? e.message : '音频上下文不可用'))
    }
  }

  // 在线源的 CORS 探测/重载可能持续数秒；这段时间内重复点击会并发建两个
  // AudioContext 和两条 media element source，必须串行化。
  const toggleEq = async () => {
    if (eqBusyRef.current) return
    eqBusyRef.current = true
    try {
      await toggleEqImpl()
    } finally {
      eqBusyRef.current = false
    }
  }

  return { teardownEq, toggleEq, setEqGain }
}
