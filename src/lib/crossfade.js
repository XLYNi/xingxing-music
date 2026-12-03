/*
 * 手动切歌交叉淡化：旧曲不能和主 <audio> 共用同一个元素，
 * 所以在切歌瞬间把旧曲的当前源与进度复制到一个隐藏的 Audio 上继续播放，
 * 等新曲真正 canplay 后再让这个“影子”淡出。只用于短过渡，不参与播放状态。
 */

const GHOST_KEY = '__xxCrossfadeGhost'

/**
 * @typedef {Object} AutoCrossfadeArgs
 * @property {number} duration
 * @property {number} currentTime
 * @property {number} crossfadeMs
 * @property {number} playlistLength
 * @property {number} currentIndex
 * @property {string} playMode
 */

/**
 * @typedef {HTMLAudioElement & {
 *   __xxCrossfadeGhost?: GhostHandle | null,
 *   sinkId?: string,
 *   setSinkId?: (id: string) => Promise<void>,
 * }} GhostSource
 */

/**
 * @typedef {Object} GhostHandle
 * @property {HTMLAudioElement} audio
 * @property {GhostSource} source
 * @property {boolean} disposed
 * @property {number} raf
 * @property {ReturnType<typeof setTimeout> | 0} timer
 * @property {boolean} [started]
 * @property {(durationMs: number) => void} [fadeOut]
 */

/**
 * 自然播放是否已进入交叉淡化窗口。
 * 顺序播放的最后一首、单曲循环和单曲队列不提前切，避免把尾奏直接掐掉。
 * @param {AutoCrossfadeArgs} args
 */
export function shouldAutoCrossfade({
  duration,
  currentTime,
  crossfadeMs,
  playlistLength,
  currentIndex,
  playMode,
}) {
  const ms = Number(crossfadeMs) || 0
  if (ms <= 0) return false
  if (!Number.isFinite(duration) || duration <= 0) return false
  const sec = ms / 1000
  if (duration <= sec + 1) return false
  if (playlistLength < 2) return false
  if (!Number.isInteger(currentIndex) || currentIndex < 0) return false
  if (playMode === 'single') return false
  if (playMode === 'order' && currentIndex >= playlistLength - 1) return false
  const remain = duration - currentTime
  return remain > 0.05 && remain <= sec
}

/** @param {GhostSource | null} sourceAudio @param {GhostHandle} handle */
function disposeGhost(sourceAudio, handle) {
  if (!handle || handle.disposed) return
  handle.disposed = true
  clearTimeout(handle.timer)
  cancelAnimationFrame(handle.raf)
  try {
    handle.audio.pause()
    handle.audio.removeAttribute('src')
    handle.audio.load()
  } catch (_) {}
  if (sourceAudio && sourceAudio[GHOST_KEY] === handle) {
    try {
      delete sourceAudio[GHOST_KEY]
    } catch (_) {
      sourceAudio[GHOST_KEY] = null
    }
  }
}

/** @param {GhostSource | null} sourceAudio */
export function cancelCrossfade(sourceAudio) {
  if (!sourceAudio) return
  const handle = sourceAudio[GHOST_KEY]
  if (handle) disposeGhost(sourceAudio, handle)
}

/** 静音切换时让正在淡出的旧曲影子跟随，避免主音源静音后尾巴还在响。 */
/** @param {GhostSource | null} sourceAudio @param {boolean} muted */
export function syncCrossfadeMuted(sourceAudio, muted) {
  const handle = sourceAudio?.[GHOST_KEY]
  if (!handle || handle.disposed) return
  handle.audio.muted = muted === true
}

/** @param {GhostSource | null} sourceAudio @returns {GhostHandle | null} */
export function startCrossfadeGhost(sourceAudio) {
  if (!sourceAudio || sourceAudio.paused) return null
  if (typeof Audio === 'undefined') return null
  const src = sourceAudio.currentSrc || sourceAudio.src
  if (!src) return null
  const at = Number(sourceAudio.currentTime) || 0
  const volume = Number(sourceAudio.volume)
  const muted = sourceAudio.muted === true
  const rate = Number(sourceAudio.playbackRate) || 1

  // 一次只能有一条影子；新切歌先把上一条收掉。
  cancelCrossfade(sourceAudio)
  const ghost = new Audio()
  ghost.preload = 'auto'
  ghost.src = src
  ghost.volume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1
  ghost.muted = muted
  ghost.playbackRate = rate
  // 用户选了非默认输出设备时，旧曲尾音也要走同一路，否则交叉淡化会从另一只设备漏出来。
  try {
    if (sourceAudio.sinkId && typeof ghost.setSinkId === 'function') {
      ghost.setSinkId(sourceAudio.sinkId).catch(() => {})
    }
  } catch (_) {}
  /** @type {GhostHandle} */
  const handle = {
    audio: ghost,
    source: sourceAudio,
    disposed: false,
    raf: 0,
    timer: /** @type {ReturnType<typeof setTimeout> | 0} */ (0),
  }
  sourceAudio[GHOST_KEY] = handle

  const cleanup = () => disposeGhost(sourceAudio, handle)
  const start = () => {
    if (handle.disposed || handle.started) return
    handle.started = true
    try {
      if (at > 0) ghost.currentTime = at
    } catch (_) {}
    ghost.play().catch(cleanup)
  }
  ghost.addEventListener('ended', cleanup)
  ghost.addEventListener('error', cleanup, { once: true })
  if (ghost.readyState >= 1) start()
  else {
    ghost.addEventListener('loadedmetadata', start, { once: true })
    // 某些缓存源不会再派发 loadedmetadata，兜底避免影子永久静默。
    handle.timer = setTimeout(() => {
      if (!handle.disposed && ghost.readyState >= 1) start()
    }, 1200)
  }

  handle.fadeOut = (/** @type {number} */ durationMs) => {
    if (handle.disposed) return
    const total = Math.max(0, Number(durationMs) || 0)
    if (!total) {
      cleanup()
      return
    }
    const from = Number(ghost.volume) || 0
    if (from <= 0) {
      cleanup()
      return
    }
    const started = performance.now()
    const tick = (/** @type {number} */ now) => {
      if (handle.disposed) return
      const k = Math.min(1, (now - started) / total)
      ghost.volume = Math.max(0, from * (1 - k))
      if (k < 1) handle.raf = requestAnimationFrame(tick)
      else cleanup()
    }
    handle.raf = requestAnimationFrame(tick)
  }
  return handle
}
