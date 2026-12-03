// 官方音源（QQ / 网易云 / 汽水）共用的请求稳定性工具。
// 只重试可恢复的传输层错误：超时、连接被重置、429、5xx 等
// 鉴权失败、无版权、参数错误等业务错误必须原样抛出，不能把用户引向错误提示。
const RETRYABLE_HTTP_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])
const RETRYABLE_NET_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EPIPE',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
])
const HTTP_STATUS_RE = /\bHTTP\s*(?:status\s*)?(\d{3})\b/i
const TRANSIENT_MESSAGE_RE =
  /(?:timeout|timed out|socket hang up|fetch failed|network|aborted|ECONN|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EPIPE|ENOTFOUND|TLS|连接|超时|网络|响应.*(?:失败|中断))/i

/**
 * @typedef {{
 *   statusCode?: unknown,
 *   status?: unknown,
 *   response?: { status?: unknown },
 *   cause?: { status?: unknown, code?: unknown },
 *   message?: unknown,
 *   name?: unknown,
 *   code?: unknown,
 *   retryable?: unknown,
 *   noRetry?: unknown,
 * }} SourceError
 * @typedef {{
 *   attempts?: number,
 *   baseDelay?: number,
 *   maxDelay?: number,
 *   isRetryable?: (err: unknown) => boolean,
 *   label?: string,
 *   onRetry?: (err: SourceError, attempt: number, delay: number, label: string) => void,
 * }} RetryOptions
 */

/** @param {unknown} err */
function httpStatusOf(err) {
  const e = /** @type {SourceError} */ (err || {})
  for (const value of [e.statusCode, e.status, e.response?.status, e.cause?.status]) {
    const status = Number(value)
    if (Number.isInteger(status) && status >= 400) return status
  }
  const m = HTTP_STATUS_RE.exec(String(e.message || ''))
  return m ? Number(m[1]) : 0
}

/** @param {unknown} err */
function isRetryableSourceError(err) {
  if (!err) return false
  const e = /** @type {SourceError} */ (err)
  // 用户主动取消不是传输故障，绝不能重试。
  if (e.name === 'AbortError' || e.code === 'ABORT_ERR') return false
  if (e.retryable === false || e.noRetry === true) return false
  if (e.retryable === true) return true
  const status = httpStatusOf(err)
  if (status) return RETRYABLE_HTTP_STATUS.has(status)
  const code = String(e.code || e.cause?.code || '')
  if (RETRYABLE_NET_CODES.has(code)) return true
  // 汽水适配层把上游 5xx/429 归一成 unavailable，把 fetch/超时归一成 network。
  if (code === 'network') return true
  return TRANSIENT_MESSAGE_RE.test(String(e.message || ''))
}

/** @param {number} ms */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** @param {number} attempt @param {number} baseDelay @param {number} maxDelay */
function retryDelay(attempt, baseDelay, maxDelay) {
  const exp = Math.min(Math.max(0, maxDelay), Math.max(0, baseDelay) * 2 ** Math.max(0, attempt - 1))
  // 加一点抖动，避免多条卡片/多次自动重试在同一毫秒撞上游。
  return Math.round(exp * (0.8 + Math.random() * 0.4))
}

/**
 * @template T
 * @param {(attempt: number) => Promise<T>} task
 * @param {RetryOptions} [options]
 * @returns {Promise<T>}
 */
async function withSourceRetry(task, options = {}) {
  const attempts = Math.max(1, Math.min(3, Number(options.attempts) || 2))
  const baseDelay = Number.isFinite(options.baseDelay) ? Number(options.baseDelay) : 350
  const maxDelay = Number.isFinite(options.maxDelay) ? Number(options.maxDelay) : 1200
  const isRetryable = typeof options.isRetryable === 'function' ? options.isRetryable : isRetryableSourceError
  const label = options.label || 'source'
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task(attempt)
    } catch (/** @type {any} */ err) {
      if (attempt >= attempts || !isRetryable(err)) throw err
      const delay = retryDelay(attempt, baseDelay, maxDelay)
      try {
        options.onRetry?.(/** @type {SourceError} */ (err), attempt, delay, label)
      } catch {}
      await sleep(delay)
    }
  }
}

// 小并发执行，保持输入顺序。汽水红心详情最多 200 首，串行会让首屏等待数分钟。
/**
 * @template T, U
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<U>} mapper
 * @returns {Promise<U[]>}
 */
async function runLimited(items, concurrency, mapper) {
  const source = Array.isArray(items) ? items : []
  if (!source.length) return []
  const limit = Math.max(1, Math.min(Number(concurrency) || 1, source.length))
  /** @type {U[]} */
  const results = new Array(source.length)
  let cursor = 0
  const worker = async () => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= source.length) return
      results[index] = await mapper(source[index], index)
    }
  }
  await Promise.all(Array.from({ length: limit }, worker))
  return results
}

module.exports = {
  RETRYABLE_HTTP_STATUS,
  RETRYABLE_NET_CODES,
  httpStatusOf,
  isRetryableSourceError,
  retryDelay,
  sleep,
  runLimited,
  withSourceRetry,
}
