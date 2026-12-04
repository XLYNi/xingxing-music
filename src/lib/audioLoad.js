/*
 * 音频元素装填辅助。
 *
 * 这里只处理“设好 src 之后”的浏览器媒体语义：等 canplay/loadedmetadata、
 * 接住 play() 拒绝、超时、汽水试听段起点，以及断点续播定位。播放令牌是否
 * 仍有效由调用方通过 isStale 注入，模块本身不依赖 React 或播放内核状态。
 */
import { isPreviewClip } from './resolveUrl.js'

export const AUDIO_READY_TIMEOUT_MS = 10000

/** @typedef {{ clipStartMs?: number, preview?: boolean }} ClipCache */

/*
 * 等音频真正可播。
 * - autoplay=true：等 canplay；同时接住 play() 的 Promise 拒绝，避免 canplay
 *   已经触发但起播被浏览器拦下时被当成成功。
 * - autoplay=false：等 loadedmetadata；preload="metadata" 的元素本来就会主动
 *   取元数据，不需要为了拿时长而 play。
 */
/**
 * @param {HTMLAudioElement | null} audio
 * @param {{ autoplay?: boolean, timeoutMs?: number, isStale?: () => boolean }} [options]
 * @returns {Promise<void>}
 */
export function waitForAudioReady(
  audio,
  { autoplay = true, timeoutMs = AUDIO_READY_TIMEOUT_MS, isStale = () => false } = {},
) {
  return new Promise((resolve, reject) => {
    if (!audio || typeof audio.addEventListener !== 'function') {
      reject(new Error('音频元素不可用'))
      return
    }
    if (isStale()) {
      reject(new Error('已取消'))
      return
    }

    let done = false
    /** @type {unknown} */
    let playRejected = null
    const cleanup = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      audio.removeEventListener('canplay', onReady)
      audio.removeEventListener('loadedmetadata', onReady)
      audio.removeEventListener('error', onError)
    }
    const onReady = () => {
      cleanup()
      if (playRejected) reject(playRejected)
      else resolve()
    }
    const onError = () => {
      cleanup()
      // 只有 3(DECODE) / 4(SRC_NOT_SUPPORTED) 能证明这份音频本身不可用，值得清缓存；
      // 2(NETWORK) 是链路问题，删掉已下好的缓存只会让下次重新下载。
      const code = Number(audio?.error?.code) || 0
      const err = /** @type {Error & { mediaFatal?: boolean }} */ (new Error('音频解码失败'))
      err.mediaFatal = code === 3 || code === 4
      reject(err)
    }
    const timer = setTimeout(
      () => {
        cleanup()
        reject(new Error('音频加载超时'))
      },
      Math.max(1, Number(timeoutMs) || AUDIO_READY_TIMEOUT_MS),
    )

    if (autoplay) {
      audio.addEventListener('canplay', onReady)
      audio.addEventListener('error', onError)
      const p = audio.play()
      if (p && typeof p.catch === 'function') {
        p.catch((e) => {
          playRejected = e || new Error('起播被阻止')
          cleanup()
          reject(playRejected)
        })
      }
    } else {
      audio.addEventListener('loadedmetadata', onReady)
      audio.addEventListener('error', onError)
      if (audio.readyState >= 1) onReady()
    }
  })
}

/*
 * 汽水试听段：只有拿到整首音频时才按 clipStartMs 跳到副歌起点。
 * 返回的函数用于在重试/失败时摘掉监听；metadata 已同步可读时会立即执行并返回 null。
 */
/**
 * @param {HTMLAudioElement | null} audio
 * @param {ClipCache | null} cached
 * @param {{ isStale?: () => boolean }} [options]
 */
export function armClipSeek(audio, cached, { isStale = () => false } = {}) {
  if (!audio || !cached?.clipStartMs) return null
  const clipStartMs = cached.clipStartMs
  let active = true
  const seek = () => {
    if (!active) return
    active = false
    audio.removeEventListener('loadedmetadata', seek)
    if (isStale()) return
    try {
      if (isPreviewClip(cached, audio.duration)) return
      const clipSec = clipStartMs / 1000
      const mediaSec = Number.isFinite(audio.duration) ? audio.duration : 0
      const max = mediaSec > 0 ? Math.max(0, mediaSec - 0.1) : clipSec
      audio.currentTime = Math.min(clipSec, max)
    } catch (_) {}
  }
  audio.addEventListener('loadedmetadata', seek)
  // 有些源设置 src 后 metadata 已经在缓存里同步可读，事件不会再补发：
  // 这时要立即补 seek，否则试听段会从 0 秒前奏开始。
  if (audio.readyState >= 1) {
    seek()
    return null
  }
  return seek
}

/** @param {HTMLAudioElement | null} audio @param {(() => void) | null} seek */
export function dropClipSeek(audio, seek) {
  if (audio && seek) audio.removeEventListener('loadedmetadata', seek)
}

/* 断点续播：canplay 之后元素已可 seek，夹到媒体真实时长内。返回实际落点。 */
/** @param {HTMLAudioElement | null} audio @param {number} startAt */
export function applyStartAt(audio, startAt) {
  const requested = Number(startAt) || 0
  if (!(requested > 0) || !audio) return 0
  const max = Number.isFinite(audio.duration) ? Math.max(0, audio.duration) : requested
  const at = Math.min(requested, max)
  try {
    audio.currentTime = at
  } catch (_) {}
  return at
}
