/*
 * 在线取流重试状态机（纯决策，不碰 DOM）。
 *
 * 播放内核只负责把“解析地址”和“装载音频”两个副作用回调传进来：
 * - resolve(attempt) 返回本次要装载的地址；
 * - load(cached, attempt) 负责设置 src、等 canplay、提交播放态。
 *
 * 这里决定何时复用本地地址、何时让缓存失效、何时重试、何时因
 * “无版权/未登录”这类确定性错误立即停止。音频元素、定时器和 React 状态
 * 仍留在 usePlaybackKernel，模块本身可以在 Node 里直接测试。
 */
import { isDefinitiveResolveError } from './playbackResolve.js'

const RETRY_DELAY_MS = 300

/** @template TCached @param {number} attempts @param {TCached | null} cached */
function cancelled(attempts, cached) {
  return { status: 'cancelled', attempts, cached }
}

/**
 * @template TCached, TResult
 * @param {{
 *   resolve: (attempt: number) => TCached | Promise<TCached>,
 *   load: (cached: TCached, attempt: number) => TResult | Promise<TResult>,
 *   isStale?: () => boolean,
 *   isLocal?: boolean,
 *   maxAttempts?: number,
 *   invalidate?: () => void,
 *   onRetry?: ((context: { error: unknown, attempt: number, cached: TCached | null }) => void | Promise<void>) | null,
 *   retryDelayMs?: number,
 *   wait?: (ms: number) => Promise<void>,
 * }} args
 */
export async function resolveStreamWithRetry({
  resolve,
  load,
  isStale = () => false,
  isLocal = false,
  maxAttempts = 5,
  invalidate = () => {},
  onRetry = null,
  retryDelayMs = RETRY_DELAY_MS,
  wait = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms)),
}) {
  if (typeof resolve !== 'function' || typeof load !== 'function') {
    throw new TypeError('resolveStreamWithRetry 需要 resolve 与 load 回调')
  }
  const limit = Math.max(1, Math.floor(Number(maxAttempts) || 1))
  /** @type {TCached | null} */
  let cached = null
  let lastErr = null

  for (let attempt = 0; attempt < limit; attempt++) {
    if (isStale()) return cancelled(attempt, cached)
    // 记录失败发生在“取流”还是“装载”：两者含义不同，见下面 catch 的注释。
    let phase = /** @type {'resolve' | 'load'} */ ('resolve')
    try {
      // 本地文件只在第一次解析，重试复用同一个地址；在线源每次重试都重新取流，
      // 否则坏 CDN 节点会被同一个签名 URL 反复命中。
      if (!cached || (attempt > 0 && !isLocal)) cached = await resolve(attempt)
      if (isStale()) return cancelled(attempt + 1, cached)
      phase = 'load'
      const result = await load(cached, attempt)
      if (isStale()) return cancelled(attempt + 1, cached)
      return { status: 'ok', result, cached, attempts: attempt + 1 }
    } catch (error) {
      if (isStale()) return cancelled(attempt + 1, cached)
      lastErr = error
      // 音源已经明确说“没有可播地址/无版权/未登录”：再换地址也不会变。
      if (isDefinitiveResolveError(error)) {
        return { status: 'failed', error, cached, attempts: attempt + 1, definitive: true }
      }
      // 取流失败：说明地址拿不到，内存里的旧地址不该再复用，清掉。
      // 装载失败：只有 audioLoad 打了 mediaFatal（解码失败/来源不支持）才证明
      // 这份音频本身不可用；10 秒超时、自动播放被拒、EQ 前置检查失败都只换地址重试，
      // 否则网络抖一次就把已经下好的歌从磁盘抹掉，下次还得重新下载。
      const fatalMedia = /** @type {{ mediaFatal?: boolean }} */ (error)?.mediaFatal === true
      if (!isLocal && (phase === 'resolve' || fatalMedia)) {
        invalidate()
      }
      if (attempt < limit - 1) {
        // 调用方在这里摘监听、暂停坏源；然后再等一小段，避免连续打上游。
        if (onRetry) await onRetry({ error, attempt, cached })
        if (isStale()) return cancelled(attempt + 1, cached)
        await wait(retryDelayMs)
        if (isStale()) return cancelled(attempt + 1, cached)
      }
    }
  }

  return { status: 'failed', error: lastErr, cached, attempts: limit }
}
