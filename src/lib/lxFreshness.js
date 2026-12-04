/*
 * 落雪聚合的"新鲜度"口径。
 *
 * 落雪只有 HTTP 拉取接口，没有推送通道，所谓"实时"只能是"够新就复用、过期就重拉"。
 * TTL 取 10 分钟：榜单本身更新频率是每天/每周级，这个值已经远密于真实更新节奏，
 * 又不会把 24 个榜单请求变成常驻轮询。失败后用更短的冷却，避免接口抖动时被反复重试。
 */
export const LX_TTL_MS = 10 * 60 * 1000
/** 上次拉取失败时，下次重试的最小间隔 */
export const LX_RETRY_MS = 60 * 1000

/**
 * 从未加载过（0）或超过 TTL 都算过期。
 * @param {number} at 上次成功加载的时间戳
 * @param {number} [now]
 * @param {number} [ttl]
 */
export function isLxStale(at, now = Date.now(), ttl = LX_TTL_MS) {
  if (!at) return true
  return now - at >= ttl
}

/**
 * 给没有超时的 IPC 加一道保险：到点先当失败处理，避免"加载中"永久卡住。
 * 落雪接口偶发有请求不返回，Promise.all 会被它一个人拖死。
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {T} fallback
 * @returns {Promise<T>}
 */
export function withTimeout(promise, ms, fallback) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), ms))])
}

/**
 * 相对时间文案，只用于展示。超过一天给具体日期。
 * @param {number} at
 * @param {number} [now]
 */
export function lxAgoLabel(at, now = Date.now()) {
  if (!at) return '尚未更新'
  const diff = Math.max(0, now - at)
  if (diff < 60 * 1000) return '刚刚'
  const minutes = Math.floor(diff / 60000)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return new Date(at).toLocaleDateString('zh-CN')
}
