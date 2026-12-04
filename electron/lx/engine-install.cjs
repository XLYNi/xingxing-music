/*
 * 落雪音源 · 引擎脚本安装
 *
 * 主引擎从内置副本修复，星海优先内置副本、缺失时按锁定哈希下载。运行时只
 * 负责把校验通过的脚本交给子进程，安装/修复逻辑独立在这里，便于分别测试。
 */
const fs = require('fs')
const crypto = require('crypto')
const path = require('path')
const { requestAsync, UA } = require('./http-client.cjs')
const { getEngineOverride, getPrimaryEngine, getSecondaryEngine } = require('./engines.cjs')
const { verifyEngineSignature } = require('./engine-signing.cjs')
const { errorMessage } = require('../lib/errors.cjs')

/** @typedef {import('./engine-runtime.cjs').EngineRuntimeConfig} EngineRuntimeConfig */

/**
 * @param {EngineRuntimeConfig} config
 */
async function assertScriptIntegrity(config) {
  const buf = await fs.promises.readFile(config.path)
  const hash = crypto.createHash('sha256').update(buf).digest('hex')
  if (hash !== String(config.sha256 || '').toLowerCase()) {
    throw new Error(`音源内核校验失败：${config.file} 的 SHA-256 与锁定值不一致，已拒绝加载`)
  }
  return buf
}

/** @type {Promise<void>|null} */
let primaryEnsurePromise = null
/** @type {Promise<void>|null} */
let secondaryEnsurePromise = null
/** @type {Promise<void>|null} */
let secondaryDownloadPromise = null
/** @type {Promise<{ ok: boolean, msg?: string }>|null} */
let secondaryWarmupPromise = null

/* 内置副本只作为首次安装来源；运行时读写 userData/lx。复制后仍按当前锁定哈希校验，避免内置文件被换掉。 */
/**
 * @param {EngineRuntimeConfig} config
 */
async function copyBundledScript(config) {
  if (!config?.bundledPath) throw new Error(`${config?.label || '引擎'} 缺少内置脚本路径`)
  const buf = await fs.promises.readFile(config.bundledPath)
  const hash = crypto.createHash('sha256').update(buf).digest('hex')
  if (hash !== String(config.sha256 || '').toLowerCase()) {
    throw new Error(`${config.label} 内置副本校验失败：期望 ${config.sha256}，实际 ${hash}`)
  }
  await fs.promises.mkdir(path.dirname(config.path), { recursive: true })
  const tmp = `${config.path}.install-${process.pid}-${Date.now()}`
  await fs.promises.writeFile(tmp, buf, { mode: 0o600 })
  try {
    await fs.promises.rename(tmp, config.path)
  } catch (err) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

/**
 * @param {EngineRuntimeConfig} config
 */
async function copyPrimaryScript(config) {
  return copyBundledScript(config)
}

/*
 * 只有“当前配置对应的那份”签名覆盖才算生效：旧版无签名状态、或签名指向别的
 * 版本/哈希，都不能阻止内置副本覆盖运行目录里的旧脚本。
 */
/**
 * @param {EngineRuntimeConfig} config
 */
function hasActivePrimaryOverride(config) {
  const entry = getEngineOverride(config?.id)
  if (!entry || typeof entry !== 'object') return false
  const version = String(entry.version || '').trim()
  const sha256 = String(entry.sha256 || '')
    .trim()
    .toLowerCase()
  if (version !== config.version || sha256 !== String(config.sha256 || '').toLowerCase()) return false
  return verifyEngineSignature({ id: config.id, version, sha256, signature: entry.signature })
}

/*
 * 运行目录里的 CCNET 可能来自旧版本安装包，哈希已与当前锁定值不同。没有生效的签名覆盖时，用内置副本原位修复；有签名覆盖时保持文件不动，交给 assertScriptIntegrity 决定是否放行。
 */
/**
 * @param {EngineRuntimeConfig} config
 */
async function ensurePrimaryScript(config) {
  if (!config?.enabled) throw new Error(`${config?.label || '主引擎'} 未启用`)
  if (fs.existsSync(config.path)) {
    if (hasActivePrimaryOverride(config)) return
    const buf = await fs.promises.readFile(config.path)
    const hash = crypto.createHash('sha256').update(buf).digest('hex')
    if (hash === String(config.sha256 || '').toLowerCase()) return
    if (!primaryEnsurePromise) {
      primaryEnsurePromise = copyPrimaryScript(config).finally(() => {
        primaryEnsurePromise = null
      })
    }
    return primaryEnsurePromise
  }
  if (!primaryEnsurePromise) {
    primaryEnsurePromise = copyPrimaryScript(config).finally(() => {
      primaryEnsurePromise = null
    })
  }
  return primaryEnsurePromise
}

/* 星海优先从内置副本复制；没有内置副本时才下载到 userData/lx。已存在的文件不覆盖：本地被改坏、或源站版本变了，都宁可拒绝加载，也不静默换脚本。 */
/**
 * @param {EngineRuntimeConfig} config
 */
async function downloadSecondaryScript(config) {
  if (!config?.sourceUrl) throw new Error('星海脚本缺少下载地址')
  const { body } = await requestAsync(config.sourceUrl, {
    timeout: 10000,
    headers: { 'user-agent': UA, accept: 'application/javascript, text/javascript, */*' },
  })
  if (typeof body !== 'string' || !body.trim()) {
    throw new Error('星海脚本下载失败：响应不是脚本文本')
  }
  const buf = Buffer.from(body, 'utf8')
  const hash = crypto.createHash('sha256').update(buf).digest('hex')
  if (hash !== String(config.sha256 || '').toLowerCase()) {
    throw new Error(`星海脚本下载校验失败：期望 ${config.sha256}，实际 ${hash}`)
  }
  await fs.promises.mkdir(path.dirname(config.path), { recursive: true })
  const tmp = `${config.path}.download-${process.pid}-${Date.now()}`
  await fs.promises.writeFile(tmp, buf, { mode: 0o600 })
  try {
    await fs.promises.rename(tmp, config.path)
  } catch (err) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

/**
 * @param {EngineRuntimeConfig} config
 */
async function ensureSecondaryScript(config) {
  if (!config?.enabled) throw new Error(`${config?.label || '第二引擎'} 未启用`)
  if (fs.existsSync(config.path)) return
  if (config.bundledPath) {
    if (!secondaryEnsurePromise) {
      secondaryEnsurePromise = copyBundledScript(config).finally(() => {
        secondaryEnsurePromise = null
      })
    }
    return secondaryEnsurePromise
  }
  if (!secondaryDownloadPromise) {
    secondaryDownloadPromise = downloadSecondaryScript(config).finally(() => {
      secondaryDownloadPromise = null
    })
  }
  return secondaryDownloadPromise
}

/**
 * @param {EngineRuntimeConfig} config
 */
async function ensureEngineFile(config) {
  if (fs.existsSync(config.path)) return
  if (config.role === 'primary') return ensurePrimaryScript(config)
  if (config.bundledPath || config.sourceUrl) return ensureSecondaryScript(config)
  throw new Error(`${config.label} 脚本不存在：${config.path}`)
}

/* 启动预热只确保脚本存在；不初始化子进程，也不发任何星海接口请求。脚本已存在时这一步完全不碰网络；缺失时才复制/下载一次。失败不影响主源。 */
function warmup() {
  const primary = getPrimaryEngine()
  const secondary = getSecondaryEngine()
  if (!primary?.enabled && !secondary?.enabled) {
    return Promise.resolve({ ok: false, msg: '主源与备用源均未启用' })
  }
  if (!secondaryWarmupPromise) {
    const tasks = []
    if (primary?.enabled) tasks.push(ensurePrimaryScript(primary))
    if (secondary?.enabled) tasks.push(ensureSecondaryScript(secondary))
    secondaryWarmupPromise = Promise.all(tasks)
      .then(() => ({ ok: true }))
      .catch((err) => ({ ok: false, msg: errorMessage(err) }))
      .finally(() => {
        secondaryWarmupPromise = null
      })
  }
  return secondaryWarmupPromise
}

module.exports = {
  assertScriptIntegrity,
  ensureEngineFile,
  ensurePrimaryScript,
  ensureSecondaryScript,
  warmup,
}
