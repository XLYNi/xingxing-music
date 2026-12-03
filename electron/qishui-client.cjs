// 汽水音乐客户端适配层（Electron 主进程）
// 底层：qishui-music-api —— 汽水「车机开放协议」，走 open.douyin.com / open.qishui.com
// 的独立授权通道，不复用 PC/App 扫码轮询链路（那条链路手机上确认后会被上游 2156 风控拒掉）。
// 本模块负责：1) 设备 ID 生成并持久化（库要求跨会话稳定复用，否则授权凭据失效）
// 2) 车机 session 用 secure-store 加密落盘，实现 sessions.get/set/clear + revision
//   3) 把库的 { ok:false, error } 结果统一抛成带 code 的 Error，供 source/login 层判断。
// 注意：车机协议只返回未加密的明文音频 URL（standard/high，视账号权益与曲目），不做 CENC 解密、不落盘缓存。
const fs = require('fs')
const { AsyncLocalStorage } = require('node:async_hooks')
const { dataFile } = require('./data-path.cjs')
const secureStore = require('./secure-store.cjs')
const { withSourceRetry } = require('./lib/source-retry.cjs')
const { abortError } = require('./lib/search-session.cjs')
const { errorMessage } = require('./lib/errors.cjs')

const SESSION_PATH = dataFile('qishui-session.json')
const DEVICE_PATH = dataFile('qishui-car-device.txt')

/** @type {string|null} */
let deviceId = null
/** @type {import('qishui-music-api').QishuiSession|null} */
let current = null
let revision = 0
/** @type {import('qishui-music-api').QishuiApi|null} */
let api = null
/** @type {typeof import('qishui-music-api')|null} */
let lib = null
let sessionLoaded = false
// 汽水库把 fetch 的 signal 固定成 25s 超时，只能通过自定义 fetch 把调用方的取消
// 信号拼进去。AsyncLocalStorage 保证并发搜索之间不会串信号。
const requestSignal = new AsyncLocalStorage()

function getLib() {
  if (!lib) lib = require('qishui-music-api')
  return lib
}

// 设备 ID 不是凭据，明文保存即可；但必须与授权时的 ID 完全一致。
function readDeviceId() {
  const { createQishuiDeviceId, isQishuiDeviceId } = getLib()
  let id = ''
  try {
    id = String(fs.readFileSync(DEVICE_PATH, 'utf8')).trim()
  } catch {}
  if (!isQishuiDeviceId(id)) {
    id = createQishuiDeviceId()
    try {
      fs.writeFileSync(DEVICE_PATH, id, 'utf8')
    } catch {}
  }
  return id
}

function persistSession() {
  void secureStore.writeJson(SESSION_PATH, { __schema: 'qishui-car.v1', session: current })
}

// 库要求的同步会话仓库：每次 set/clear 都要递增 revision。
const sessions = {
  get deviceId() {
    return deviceId || ''
  },
  get revision() {
    return revision
  },
  get: () => current,
  /** @param {import('qishui-music-api').QishuiSession} value */
  set: (value) => {
    current = value
    revision += 1
    persistSession()
  },
  clear: () => {
    current = null
    revision += 1
    persistSession()
  },
}

// 启动时 isLoggedIn 可能早于 getApi，不能等第一次请求才恢复会话。
// secureStore 尚未 init 时先不标记 loaded，等初始化完成后的状态查询再读。
function restoreSession() {
  if (sessionLoaded || !secureStore.isInitialized()) return
  sessionLoaded = true
  deviceId = deviceId || readDeviceId()
  try {
    const saved =
      /** @type {{ __schema?: string, session?: import('qishui-music-api').QishuiSession }|null} */ (
        secureStore.readJson(SESSION_PATH, null)
      )
    const s = saved?.session
    if (saved?.__schema === 'qishui-car.v1' && s && s.deviceId === deviceId && s.ticket && s.userId) {
      current = s
    }
  } catch {}
}

function getApi() {
  if (api) return api
  const { createQishuiApi } = getLib()
  deviceId = readDeviceId()
  restoreSession()
  /** @type {(input: URL|Request|string, init?: RequestInit) => Promise<Response>} */
  const fetchWithCancel = (url, init = {}) => {
    const signal = /** @type {AbortSignal|undefined} */ (requestSignal.getStore())
    if (!signal) return globalThis.fetch(url, init)
    if (signal.aborted) return Promise.reject(abortError())
    const timeout = init.signal
    const signals = [timeout, signal].filter((s) => s instanceof AbortSignal)
    const combined =
      signals.length > 1 && typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : signal
    return globalThis.fetch(url, { ...init, signal: combined })
  }
  api = createQishuiApi({ deviceId, sessions, fetch: fetchWithCancel, log: () => {} })
  return api
}

// 库内部已有 25s 超时和一次 client token 过期重放，但没有网络重试。
// 只对只读操作补一次退避重试：登录二维码轮询/退出/写操作不能重放。
const RETRYABLE_QISHUI_READS = new Set([
  'login_status',
  'search',
  'search_playlists',
  'song_detail',
  'audio',
  'lyrics',
  'user_playlists',
  'playlist_detail',
  'playlist_tracks',
  'artist_detail',
  'artist_songs',
  'feed',
  'feed_modes',
  'liked_songs',
  'recent_played',
  'check_tracks',
])

/**
 * @param {unknown} err
 */
function isQishuiTransient(err) {
  const code = String(/** @type {{code?: string}} */ (err)?.code || '')
  if (code === 'network' || code === 'invalid-response') return true
  // 库把 HTTP 429 归一成 unavailable（无 upstreamCode）；带 upstreamCode 的是业务拒绝，不重试。
  if (code === 'unavailable' && !(/** @type {{upstreamCode?: string}} */ (err)?.upstreamCode)) return true
  return false
}

// 统一调用入口：库返回 { ok:false, error } 而不是 throw，这里转成 Error 便于上层分类。
/**
 * @param {import('qishui-music-api').QishuiOperation} operation
 * @param {import('qishui-music-api').QishuiParams} [params]
 * @param {{ signal?: AbortSignal|null, retry?: boolean }} [options]
 * @returns {Promise<unknown>}
 */
async function call(operation, params = {}, options = {}) {
  const signal = options.signal
  const run = async () => {
    if (signal?.aborted) throw abortError()
    const res = await requestSignal.run(signal, () => getApi().request(operation, params))
    if (!res?.ok) {
      const err = /** @type {Error & { code?: string, upstreamCode?: string, stage?: string }} */ (
        new Error(res?.error?.message || '汽水车机接口调用失败')
      )
      err.code = res?.error?.code
      err.upstreamCode = res?.error?.upstreamCode
      err.stage = res?.error?.stage
      throw err
    }
    return res.data
  }
  if (options.retry === false || !RETRYABLE_QISHUI_READS.has(operation)) return run()
  return withSourceRetry(run, {
    attempts: 2,
    baseDelay: 400,
    maxDelay: 900,
    label: `qishui-${operation}`,
    isRetryable: isQishuiTransient,
    onRetry: (err, attempt) =>
      console.warn('[qishui] 只读请求失败，自动重试', operation, attempt, err?.code || errorMessage(err)),
  })
}

function isLoggedIn() {
  // 不触发网络：先恢复落盘会话，再看内存是否存在（过期由库在 login_status 时自行清理）。
  restoreSession()
  return Boolean(current?.ticket && current?.userId)
}

function currentUser() {
  restoreSession()
  return current?.user || null
}

/**
 * @param {unknown} err
 */
function errCode(err) {
  const data = /** @type {{ error?: { code?: string }, code?: string, message?: string }} */ (err)
  return String(
    data?.error?.code || data?.code || (typeof data?.message === 'string' ? data.message : '') || err || '',
  )
}

// 只有明确的鉴权错误才提示重新登录；网络/上游临时错误不该把用户踢下线。
/**
 * @param {unknown} err
 */
function isAuthError(err) {
  return /** @type {{code?: string}} */ (err)?.code === 'auth-required' || /auth-required/i.test(errCode(err))
}

// 只清本地会话，不依赖远端 logout 成功（离线时也必须能退出）。
function clearSession() {
  sessions.clear()
}

function resetClient() {
  api = null
  lib = null
  deviceId = null
  current = null
  revision = 0
  sessionLoaded = false
}

module.exports = {
  getApi,
  call,
  isLoggedIn,
  currentUser,
  persistSession,
  isAuthError,
  errCode,
  resetClient,
  clearSession,
  SESSION_PATH,
  DEVICE_PATH,
}
