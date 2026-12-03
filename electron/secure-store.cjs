// 登录凭据落盘保护：优先用 Electron safeStorage（Windows 走 DPAPI，绑定当前用户），不可用时退回明文，保证旧机器/无密钥环境仍能登录。
// 文件格式：SS1:<base64(密文)>；旧明文文件读取时自动兼容，并在下次写入时升级。
// Electron 45 起 safeStorage 的同步 API 已弃用，46 会移除；这里改成：- 启动时一次异步 init：读取/解密到内存缓存
// - 业务代码继续同步 read/readJson，避免 13 处调用链全部改成 Promise
// - write 立即更新缓存，落盘走串行队列异步加密，退出前可 flush。
const fs = require('fs')
const crypto = require('crypto')
const { app, safeStorage } = require('electron')

const PREFIX = 'SS1:'
/** @type {Map<string, string>} */
const cache = new Map()
/** @type {Map<string, Promise<{ ok: boolean, error?: string }>>} */
const pending = new Map()
/** @type {Map<string, string>} */
const failures = new Map()
let encryptionAvailable = false
let initialized = false

/** @typedef {{ result: string, shouldReEncrypt: boolean }} DecryptResult */

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function canEncrypt() {
  return encryptionAvailable
}

function plaintextAllowed() {
  // 安装态必须 fail-closed：safeStorage 不可用时拒绝把 Cookie/会话写成明文
  // 开发态留明文兼容，避免无密钥环的调试机完全无法登录（日志仍会明确告警）。
  try {
    return !app?.isPackaged
  } catch {
    return true
  }
}

async function detectEncryption() {
  try {
    if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
      // Electron 45+: 异步加密器需要先初始化，不能再用同步 isEncryptionAvailable 判定
      encryptionAvailable = !!(await safeStorage.isAsyncEncryptionAvailable())
    } else {
      // Electron 43/44 兼容：旧版只有同步探测
      encryptionAvailable = !!safeStorage.isEncryptionAvailable()
    }
  } catch {
    encryptionAvailable = false
  }
  return encryptionAvailable
}

/**
 * @param {string} plain
 * @returns {Promise<Buffer>}
 */
async function encryptString(plain) {
  if (typeof safeStorage.encryptStringAsync === 'function') {
    return safeStorage.encryptStringAsync(plain)
  }
  return safeStorage.encryptString(plain)
}

/**
 * @param {Buffer} encrypted
 * @returns {Promise<DecryptResult>}
 */
async function decryptString(encrypted) {
  if (typeof safeStorage.decryptStringAsync === 'function') {
    const result = await safeStorage.decryptStringAsync(encrypted)
    return result && typeof result === 'object'
      ? result
      : { result: String(result || ''), shouldReEncrypt: false }
  }
  return { result: safeStorage.decryptString(encrypted), shouldReEncrypt: false }
}

/**
 * @param {string} file
 * @param {string} plain
 */
async function persist(file, plain) {
  let payload = plain
  if (plain && encryptionAvailable) {
    try {
      const encrypted = await encryptString(plain)
      payload = PREFIX + Buffer.from(encrypted).toString('base64')
    } catch (err) {
      // 加密器可用但本次加密失败，不等于系统不支持加密：拒绝静默降级为明文。
      // 保留上一次落盘内容，当前进程内仍用缓存维持登录态，由调用方决定是否提示。
      console.error('[secure-store] 加密失败，拒绝明文落盘:', file, errorMessage(err))
      throw new Error('凭据加密失败，已阻止明文写入：' + errorMessage(err))
    }
  } else if (plain) {
    if (!plaintextAllowed()) {
      throw new Error('safeStorage 不可用，已阻止明文保存凭据')
    }
    // 开发态兼容：safeStorage 在部分无密钥环环境不可用，只能明文并留痕。
    console.warn('[secure-store] safeStorage 不可用，凭据将以明文保存:', file)
  }
  // 原子写：唯一临时名 + fsync，避免进程被杀/并发留下半截凭据或互相覆盖
  // 32 位随机后缀碰撞面偏小，改成 8 字节（64 位）；落盘后再补一次 0600。
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`
  /** @type {import('fs').promises.FileHandle|null} */
  let fd = null
  try {
    fd = await fs.promises.open(tmp, 'w', 0o600)
    await fd.writeFile(payload, 'utf8')
    try {
      await fd.sync()
    } catch {}
    await fd.close()
    fd = null
    await fs.promises.rename(tmp, file)
    try {
      await fs.promises.chmod(file, 0o600)
    } catch {}
  } catch (err) {
    try {
      if (fd) await fd.close()
    } catch {}
    try {
      await fs.promises.unlink(tmp)
    } catch {}
    throw err
  }
}

/**
 * @param {string} file
 * @param {string} text
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
function write(file, text) {
  const plain = String(text || '')
  cache.set(file, plain)
  const queued = pending.get(file)
  const previous = queued === undefined ? Promise.resolve({ ok: true }) : queued
  const next = previous
    .catch(() => {})
    .then(async () => {
      try {
        await persist(file, plain)
        failures.delete(file)
        return { ok: true }
      } catch (err) {
        const msg = errorMessage(err)
        // 写失败必须可被调用方观察到；不再只 console.warn 后当成功。
        // 缓存仍保留当前登录态，但 flush/write 会把失败上报。
        failures.set(file, msg)
        console.warn('[secure-store] write failed:', file, msg)
        return { ok: false, error: msg }
      }
    })
  pending.set(file, next)
  void next.finally(() => {
    if (pending.get(file) === next) pending.delete(file)
  })
  return next
}

/**
 * @param {string} raw
 */
function decodeFallback(raw) {
  if (!raw.startsWith(PREFIX)) return raw
  // 未 init 时不要直接把密文当"未登录"。先尝试同步解密（Electron 45 仍保留
  // decryptString），失败才回空串，避免启动早期的状态查询把已登录误判为未登录。
  try {
    if (typeof safeStorage.decryptString === 'function' && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(raw.slice(PREFIX.length), 'base64')) || ''
    }
  } catch {}
  console.warn('[secure-store] 初始化前无法同步解密，按未登录处理:', 'encrypted credential')
  return ''
}

/**
 * @param {string} file
 */
function read(file) {
  if (cache.has(file)) return cache.get(file) || ''
  try {
    return decodeFallback(fs.readFileSync(file, 'utf8'))
  } catch {
    return ''
  }
}

/**
 * @param {string[]} files
 */
async function init(files = []) {
  await detectEncryption()
  const paths = [...new Set(files.map((f) => String(f || '')).filter(Boolean))]
  for (const file of paths) {
    let raw = ''
    try {
      raw = await fs.promises.readFile(file, 'utf8')
    } catch {
      cache.set(file, '')
      continue
    }
    if (raw.startsWith(PREFIX)) {
      if (!encryptionAvailable) {
        // 不在缓存里写空串：read 仍可尝试同步 API 解密；直接缓存空串会把
        // “本次初始化时异步加密器未就绪”永久判成未登录。
        console.warn('[secure-store] 异步加密不可用，保留密文等待同步解密:', file)
        continue
      }
      try {
        const decrypted = await decryptString(Buffer.from(raw.slice(PREFIX.length), 'base64'))
        cache.set(file, decrypted.result || '')
        // Windows DPAPI/密钥轮换后，旧密文需要重新加密；失败不影响本次登录
        if (decrypted.shouldReEncrypt && decrypted.result) {
          await write(file, decrypted.result)
        }
      } catch (err) {
        console.warn('[secure-store] 解密失败，保留密文不覆盖:', file, errorMessage(err))
      }
      continue
    }
    cache.set(file, raw)
    // 旧明文凭据迁移为密文；失败不影响读取（缓存已经是明文）
    if (raw) await write(file, raw)
  }
  initialized = true
  return { encryptionAvailable, files: paths.length }
}

// 兼容旧调用：init 已经处理迁移；对已缓存文件再写一次即可
/**
 * @param {string} file
 */
async function migrate(file) {
  if (!cache.has(file)) {
    await init([file])
    return
  }
  const plain = cache.get(file) || ''
  if (plain) await write(file, plain)
}

/**
 * @template T
 * @param {string} file
 * @param {T} fallback
 * @returns {T}
 */
function readJson(file, fallback) {
  const raw = read(file)
  if (!raw) return fallback
  try {
    return /** @type {T} */ (JSON.parse(raw))
  } catch (err) {
    // JSON 损坏不能静默当成"没登录"。留日志并保留坏文件副本，便于用户恢复。
    console.warn('[secure-store] JSON 解析失败，使用兜底值:', file, errorMessage(err))
    try {
      fs.copyFileSync(file, `${file}.corrupt-${Date.now()}`)
    } catch {}
    return fallback
  }
}

/**
 * @param {string} file
 * @param {unknown} value
 */
function writeJson(file, value) {
  return write(file, JSON.stringify(value))
}

async function flush() {
  // 写入可能持续产生新任务；退出路径不能无限等待，最多跑 10 轮后交给调用方的超时兜底。
  for (let i = 0; i < 10 && pending.size; i += 1) {
    await Promise.allSettled([...pending.values()])
  }
  return {
    ok: failures.size === 0,
    failures: [...failures.entries()].map(([file, error]) => ({ file, error })),
  }
}

function isInitialized() {
  return initialized
}

module.exports = { init, flush, read, write, migrate, readJson, writeJson, canEncrypt, isInitialized }
