// 渲染层统一超时：超时返回可读错误，不把底层 promise 的拒绝原因吞掉。
/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} [ms]
 * @param {string} [message]
 * @returns {Promise<T>}
 */
export function withTimeout(promise, ms = 8000, message = '获取播放地址超时，请检查网络后重试') {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}
