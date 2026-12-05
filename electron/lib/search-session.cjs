/*
 * 搜索取消会话（主进程）
 *
 * 渲染层每次新搜索会生成一个 sessionId，并把同一个 id 发给本轮所有音源 IPC。
 * 用户改词、清空搜索或看门狗超时时，渲染层调用 search-cancel；主进程据此
 * 中止该会话内仍挂起的 handle 调用，迟到结果不会再返回渲染层。
 *
 * 说明：IPC 业务层会立刻结束等待；QQ/网易云/落雪把 signal 传到 HTTP 请求并
 * destroy socket，汽水通过注入自定义 fetch 合并 signal。即使底层仍有个别请求
 * 在超时前收尾，也不会再返回渲染层或参与本轮合并。
 */
/** @type {Map<string, AbortController>} */
const sessions = new Map()

/** @returns {NodeJS.ErrnoException} */
function abortError() {
  const err = /** @type {NodeJS.ErrnoException} */ (new Error('搜索已取消'))
  err.name = 'AbortError'
  err.code = 'ABORT_ERR'
  return err
}

/**
 * @param {string} sessionId
 * @param {string} source
 * @returns {{ signal: AbortSignal | null, finish: () => void }}
 */
function beginSearchRequest(sessionId, source) {
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (!id) return { signal: null, finish: () => {} }
  const key = `${id}\u0000${source || 'unknown'}`
  // 同一会话同一音源重复发起时，旧请求必须让位，避免两个结果同时回来。
  const previous = sessions.get(key)
  if (previous) previous.abort()
  const controller = new AbortController()
  sessions.set(key, controller)
  return {
    signal: controller.signal,
    finish: () => {
      if (sessions.get(key) === controller) sessions.delete(key)
    },
  }
}

/** @param {string | undefined} sessionId @returns {number} */
function cancelSearchSession(sessionId) {
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (!id) return 0
  const prefix = `${id}\u0000`
  let count = 0
  for (const [key, controller] of sessions) {
    if (!key.startsWith(prefix)) continue
    controller.abort()
    sessions.delete(key)
    count += 1
  }
  return count
}

/**
 * @template T
 * @param {Promise<T> | T} promise
 * @param {AbortSignal | null} signal
 * @returns {Promise<T>}
 */
function abortable(promise, signal) {
  if (!signal) return Promise.resolve(promise)
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      cleanup()
      reject(abortError())
    }
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(promise).then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (err) => {
        cleanup()
        reject(err)
      },
    )
  })
}

/**
 * @template T
 * @param {string} sessionId
 * @param {string} source
 * @param {(signal: AbortSignal | null) => Promise<T> | T} task
 * @returns {Promise<T>}
 */
async function withSearchRequest(sessionId, source, task) {
  const { signal, finish } = beginSearchRequest(sessionId, source)
  try {
    return await abortable(
      Promise.resolve().then(() => task(signal)),
      signal,
    )
  } finally {
    finish()
  }
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ isMainContentSender?: (event: import('electron').IpcMainEvent) => boolean }} [options]
 */
function registerSearchCancel(ipcMain, { isMainContentSender } = {}) {
  ipcMain.on('search-cancel', (event, payload = {}) => {
    // 和其它 IPC 一样只认主窗口主 frame：否则任意子 frame/隐藏窗口都能中止别人的搜索。
    if (isMainContentSender && !isMainContentSender(event)) return
    const { sessionId } = /** @type {{ sessionId?: string }} */ (payload)
    cancelSearchSession(sessionId)
  })
}

module.exports = {
  beginSearchRequest,
  cancelSearchSession,
  abortable,
  withSearchRequest,
  registerSearchCancel,
  abortError,
}
