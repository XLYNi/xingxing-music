/*
 * 输入联想的公共节流层。
 *
 * 联想是"每敲一个字打一轮"的高频通道，直接透传给上游会同时踩两个坑：上游按 IP 限流
 * （smartbox 会回过空壳、网易 suggest 会回 502），以及快速输入时前一次请求还没回来就被
 * 后一次顶掉，白白多打几倍流量。四个音源各自的上游结构不同，节流和取消的语义却完全一致，
 * 所以放在这里统一实现：
 *
 *   1. 同一个词在 TTL 内复用结果 —— "周杰"→"周杰伦"→"周杰" 不会重复打上游；
 *   2. 同一个词在途时合并请求，共享同一个 Promise；
 *   3. 换词时主动 abort 上一次请求，连接立刻释放，不靠调用方传信号；
 *   4. 空结果不入缓存 —— 限流也会表现为空列表，缓存下来会把"这次没搜到"钉死十秒。
 *
 * 被顶掉的那一次返回 null，上层按"这次不算数"静默丢弃即可。
 */

/** 命中缓存的有效期：联想是辅助信息，十秒内上游排序基本不变。 */
const DEFAULT_TTL_MS = 10_000
/** 缓存条目上限：键盘输入会制造大量前缀词，必须设硬顶防止无界增长。 */
const DEFAULT_MAX_ENTRIES = 24

/**
 * @template T
 * @typedef {(keyword: string, signal: AbortSignal) => Promise<T>} SuggestLoader
 */

/**
 * @template T
 * @param {SuggestLoader<T>} load
 * @param {{ ttl?: number, max?: number }} [options]
 * @returns {(keyword: string) => Promise<T | null>}
 */
function createSuggestCache(load, options = {}) {
  const ttl = options.ttl ?? DEFAULT_TTL_MS
  const max = options.max ?? DEFAULT_MAX_ENTRIES

  /** @type {Map<string, { at: number, value: T }>} */
  const cache = new Map()
  /** @type {Map<string, Promise<T | null>>} */
  const inflight = new Map()
  /** @type {AbortController | null} */
  let current = null

  function prune() {
    const now = Date.now()
    for (const [key, entry] of cache) {
      if (now - entry.at >= ttl) cache.delete(key)
    }
    while (cache.size > max) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
  }

  /**
   * @param {T} value
   * @returns {boolean}
   */
  function worthCaching(value) {
    if (!value) return false
    if (Array.isArray(value)) return value.length > 0
    return true
  }

  /** @param {string} keyword @returns {Promise<T | null>} */
  return async function suggest(keyword) {
    const q = String(keyword || '').trim()
    if (!q) return null
    // 大小写不敏感：英文歌手名在输入法里大小写随意，没必要分成两个缓存键。
    const key = q.toLowerCase()

    const hit = cache.get(key)
    if (hit) {
      if (Date.now() - hit.at < ttl) return hit.value
      cache.delete(key)
    }
    const pending = inflight.get(key)
    // 同一个词正在路上：直接合流，不能先 abort —— 那等于把这次请求自己掐掉。
    if (pending) return pending

    current?.abort()
    const controller = new AbortController()
    current = controller

    // 同一个词不会在这里被替换（在途时上面已经合流返回），所以收尾直接按 key 清即可，
    // 不需要再比对 Promise 身份。
    const task = (async () => {
      try {
        const value = await load(q, controller.signal)
        // 被顶掉的请求即使拿到了结果也不入缓存：它对应的下拉早就不在屏幕上了。
        if (!controller.signal.aborted && worthCaching(value)) {
          cache.set(key, { at: Date.now(), value })
          prune()
        }
        return value
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return null
        throw err
      } finally {
        inflight.delete(key)
        if (current === controller) current = null
      }
    })()
    inflight.set(key, task)
    return task
  }
}

module.exports = { createSuggestCache, DEFAULT_TTL_MS, DEFAULT_MAX_ENTRIES }
