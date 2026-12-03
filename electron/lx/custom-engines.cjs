/*
 * 自定义 LX 音源脚本
 *
 * 用户导入的 .js 脚本独立存放在 userData/lx/custom-engines；导入时只做 UTF-8
 * 解码、大小上限和语法编译检查，不执行脚本。默认不启用，用户手动打开后才交给
 * engine-runtime 的独立 utilityProcess 运行。
 *
 * 与内置 CCNET / 星海不同，自定义脚本没有发布方签名；这里保存导入时的
 * SHA-256，运行时仍按同一份字节校验，避免落盘后文件被替换却继续加载。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const vm = require('vm')
const { writeFileAtomic } = require('../lib/atomic-write.cjs')
const { isSha256 } = require('../lib/hash.cjs')

const DATA_DIR =
  String(process.env.XINGXING_DATA_DIR || '').trim() || path.join(os.tmpdir(), 'xingxing-music-data')
const CUSTOM_DIR = path.join(DATA_DIR, 'lx', 'custom-engines')
const STATE_PATH = path.join(CUSTOM_DIR, 'custom-engines.json')
const MAX_SCRIPT_BYTES = 4 * 1024 * 1024
const MAX_CUSTOM_ENGINES = 8
const CUSTOM_ID_RE = /^custom-[a-f0-9]{12}$/
const CUSTOM_FILE_RE = /^custom-[a-f0-9]{12}\.js$/
// 设置页每次刷新都会走 toPublic；按 mtime + size 缓存哈希，避免 8×4MB 脚本反复同步读盘。
/** @type {Map<string, { mtimeMs: number, size: number, hash: string }>} */
const integrityCache = new Map()
let corruptStateBackedUp = false

/** @typedef {{ id: string, file: string, originalName: string, label: string, version: string, author: string, description: string, homepage: string, sha256: string, size: number, enabled: boolean, platforms: string[], importedAt: string }} CustomEngine */

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * @param {Buffer} buf
 */
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function backupCorruptState() {
  if (corruptStateBackedUp) return
  try {
    if (!fs.existsSync(STATE_PATH)) return
    corruptStateBackedUp = true
    fs.copyFileSync(STATE_PATH, `${STATE_PATH}.corrupt-${Date.now()}`)
  } catch {
    /* 备份失败不能阻止应用继续以空列表启动 */
  }
}

function readState() {
  try {
    const parsed = /** @type {{ engines?: unknown[] }} */ (JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')))
    if (!Array.isArray(parsed?.engines)) throw new Error('自定义音源状态格式无效')
    const list = parsed.engines
    corruptStateBackedUp = false
    return /** @type {CustomEngine[]} */ (list.map(normalizeEntry).filter(Boolean))
  } catch {
    backupCorruptState()
    return []
  }
}

/**
 * @param {unknown} raw
 * @returns {CustomEngine|null}
 */
function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null
  const data = /** @type {Record<string, unknown>} */ (raw)
  const id = String(data.id || '').trim()
  if (!CUSTOM_ID_RE.test(id)) return null
  const file = String(data.file || `${id}.js`).trim()
  if (!CUSTOM_FILE_RE.test(file) || path.basename(file) !== file) return null
  const hash = String(data.sha256 || '')
    .trim()
    .toLowerCase()
  if (!isSha256(hash)) return null
  const originalName =
    String(data.originalName || file)
      .trim()
      .slice(0, 160) || file
  const label =
    String(data.label || originalName.replace(/\.js$/i, ''))
      .trim()
      .slice(0, 60) || id
  const platforms = Array.isArray(data.platforms)
    ? [...new Set(data.platforms.map((v) => String(v || '').trim()).filter(Boolean))].slice(0, 20)
    : []
  return {
    id,
    file,
    originalName,
    label,
    version:
      String(data.version || '1.0.0')
        .trim()
        .slice(0, 40) || '1.0.0',
    author: String(data.author || '')
      .trim()
      .slice(0, 120),
    description: String(data.description || '')
      .trim()
      .slice(0, 300),
    homepage: String(data.homepage || '')
      .trim()
      .slice(0, 300),
    sha256: hash,
    size: Math.max(0, Number(data.size) || 0),
    enabled: data.enabled === true,
    platforms,
    importedAt: String(data.importedAt || '').trim(),
  }
}

/**
 * @param {CustomEngine[]} engines
 */
function writeState(engines) {
  fs.mkdirSync(CUSTOM_DIR, { recursive: true })
  const ok = writeFileAtomic(STATE_PATH, JSON.stringify({ version: 1, engines }, null, 2))
  if (!ok) throw new Error('自定义音源状态写入失败')
}

/**
 * @param {CustomEngine} entry
 */
function toPublic(entry) {
  const fullPath = path.join(CUSTOM_DIR, entry.file)
  const fileExists = fs.existsSync(fullPath)
  let integrityOk = false
  if (fileExists) {
    try {
      const stat = fs.statSync(fullPath)
      if (!stat.isFile() || stat.size !== entry.size) {
        integrityCache.delete(fullPath)
      } else {
        const cached = integrityCache.get(fullPath)
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
          integrityOk = cached.hash === entry.sha256
        } else {
          const hash = sha256(fs.readFileSync(fullPath))
          integrityCache.set(fullPath, { mtimeMs: stat.mtimeMs, size: stat.size, hash })
          integrityOk = hash === entry.sha256
        }
      }
    } catch {
      integrityCache.delete(fullPath)
      integrityOk = false
    }
  } else {
    integrityCache.delete(fullPath)
  }
  return {
    id: entry.id,
    label: entry.label,
    version: entry.version,
    author: entry.author,
    description: entry.description,
    homepage: entry.homepage,
    originalName: entry.originalName,
    sha256: entry.sha256,
    size: entry.size,
    enabled: entry.enabled,
    platforms: entry.platforms,
    importedAt: entry.importedAt,
    fileExists,
    integrityOk,
  }
}

/**
 * @param {CustomEngine|null|undefined} entry
 */
function toConfig(entry) {
  if (!entry) return null
  const fullPath = path.join(CUSTOM_DIR, entry.file)
  return {
    id: entry.id,
    label: entry.label,
    version: entry.version,
    file: entry.file,
    path: fullPath,
    sha256: entry.sha256,
    role: 'custom',
    enabled: entry.enabled === true,
    platforms: entry.platforms.slice(),
    allowedHosts: [],
    maxCrashes: 3,
    custom: true,
    originalName: entry.originalName,
  }
}

/**
 * @param {string} script
 * @param {string} fallbackName
 */
function parseMetadata(script, fallbackName) {
  const head = script.slice(0, 4000)
  /** @type {Record<string, string>} */
  const info = {}
  for (const key of ['name', 'description', 'version', 'author', 'homepage']) {
    const matched = head.match(new RegExp('@' + key + '\\s+([^\\r\\n]+)'));
    info[key] = matched ? matched[1].replace(/\*\/\s*$/, '').trim() : ''
  }
  return {
    label: (info.name || fallbackName || '自定义音源').slice(0, 60),
    version: (info.version || '1.0.0').slice(0, 40),
    author: (info.author || '').slice(0, 120),
    description: (info.description || '').slice(0, 300),
    homepage: (info.homepage || '').slice(0, 300),
  }
}

/**
 * @param {string} text
 */
function validateScript(text) {
  if (!text.trim()) throw new Error('音源脚本为空')
  if (Buffer.byteLength(text, 'utf8') > MAX_SCRIPT_BYTES) {
    throw new Error(`音源脚本超过 ${MAX_SCRIPT_BYTES >> 20} MB 上限`)
  }
  try {
    // 只编译不执行：语法错误在导入阶段就拒绝，避免用户打开开关后才发现脚本不可用。
    new vm.Script(text, { filename: 'custom-lx-source.js' })
  } catch (err) {
    throw new Error('音源脚本语法错误：' + errorMessage(err))
  }
}

/**
 * @param {string} target
 * @param {Buffer} buf
 */
/**
 * @param {string} target
 * @param {Buffer} buf
 */
function writeScriptFile(target, buf) {
  fs.mkdirSync(CUSTOM_DIR, { recursive: true })
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, buf, { mode: 0o600 })
  try {
    fs.renameSync(tmp, target)
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {}
    throw err
  }
  // 文件刚被替换，下一次 list 必须重新计算哈希。
  integrityCache.delete(target)
}

/**
 * @param {string} sourcePath
 */
async function importScriptFile(sourcePath) {
  const absolute = path.resolve(String(sourcePath || ''))
  if (path.extname(absolute).toLowerCase() !== '.js') throw new Error('请选择 .js 音源脚本文件')
  const stat = await fs.promises.stat(absolute)
  if (!stat.isFile()) throw new Error('请选择 .js 音源脚本文件')
  if (stat.size <= 0) throw new Error('音源脚本为空')
  if (stat.size > MAX_SCRIPT_BYTES) throw new Error(`音源脚本超过 ${MAX_SCRIPT_BYTES >> 20} MB 上限`)

  const raw = await fs.promises.readFile(absolute)
  let text = raw.toString('utf8')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  validateScript(text)

  const normalized = Buffer.from(text, 'utf8')
  const hash = sha256(normalized)
  const engines = readState()
  const existing = engines.find((entry) => entry.sha256 === hash)
  if (existing) {
    // 条目还在但脚本被手动删掉或改过时，重新导入相同脚本应当把文件补回/恢复，
    // 而不是只返回一个永远校验失败的重复项。
    const target = path.join(CUSTOM_DIR, existing.file)
    let needsWrite = !fs.existsSync(target)
    if (!needsWrite) {
      try {
        needsWrite = sha256(fs.readFileSync(target)) !== hash
      } catch {
        needsWrite = true
      }
    }
    if (needsWrite) writeScriptFile(target, normalized)
    return { engine: toPublic(existing), duplicate: true }
  }
  if (engines.length >= MAX_CUSTOM_ENGINES) {
    throw new Error(`最多保存 ${MAX_CUSTOM_ENGINES} 个自定义音源，请先删除不用的脚本`)
  }

  const id = `custom-${hash.slice(0, 12)}`
  const file = `${id}.js`
  const target = path.join(CUSTOM_DIR, file)
  const originalName = path.basename(absolute).slice(0, 160) || file
  const meta = parseMetadata(text, originalName.replace(/\.js$/i, ''))
  const entry = {
    id,
    file,
    originalName,
    ...meta,
    sha256: hash,
    size: normalized.length,
    enabled: false,
    platforms: [],
    importedAt: new Date().toISOString(),
  }

  writeScriptFile(target, normalized)
  try {
    writeState([...engines, entry])
  } catch (err) {
    try {
      fs.rmSync(target, { force: true })
    } catch {}
    throw err
  }
  return { engine: toPublic(entry), duplicate: false }
}

function listCustomEngines() {
  return readState().map(toPublic)
}

/**
 * @param {string} id
 */
function getCustomEngine(id) {
  return toConfig(readState().find((entry) => entry.id === String(id || '')))
}

function getEnabledCustomEngines() {
  return readState()
    .filter((entry) => entry.enabled)
    .map(toConfig)
    .filter((entry) => entry !== null)
}

/**
 * @param {string} id
 * @param {boolean} enabled
 */
function setCustomEngineEnabled(id, enabled) {
  const engines = readState()
  const entry = engines.find((item) => item.id === String(id || ''))
  if (!entry) return null
  entry.enabled = enabled === true
  writeState(engines)
  return toPublic(entry)
}

/**
 * @param {string} id
 * @param {string[]} platforms
 */
function setCustomEnginePlatforms(id, platforms) {
  const engines = readState()
  const entry = engines.find((item) => item.id === String(id || ''))
  if (!entry) return null
  const next = Array.isArray(platforms)
    ? [...new Set(platforms.map((v) => String(v || '').trim()).filter(Boolean))].slice(0, 20)
    : []
  if (next.join('|') !== entry.platforms.join('|')) {
    entry.platforms = next
    writeState(engines)
  }
  return toPublic(entry)
}

/**
 * @param {string} id
 */
function removeCustomEngine(id) {
  const engines = readState()
  const entry = engines.find((item) => item.id === String(id || ''))
  if (!entry) return null
  writeState(engines.filter((item) => item.id !== entry.id))
  const target = path.join(CUSTOM_DIR, entry.file)
  integrityCache.delete(target)
  try {
    fs.rmSync(target, { force: true })
  } catch {}
  return toPublic(entry)
}

module.exports = {
  getCustomEngine,
  getEnabledCustomEngines,
  importScriptFile,
  listCustomEngines,
  removeCustomEngine,
  setCustomEngineEnabled,
  setCustomEnginePlatforms,
}
