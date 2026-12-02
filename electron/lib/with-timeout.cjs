/* 共享超时工具：不同调用点对超时的处理不一样，这里只提供两种明确语义。 */

function withTimeout(promise, ms, message = '操作超时') {
  let timer = null
  const timeout = new Promise((_, reject) => {
    const err = /** @type {NodeJS.ErrnoException} */ (new Error(String(message)))
    err.code = 'ETIMEDOUT'
    timer = setTimeout(() => reject(err), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

function withTimeoutOrNull(promise, ms) {
  let timer = null
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

module.exports = { withTimeout, withTimeoutOrNull }
