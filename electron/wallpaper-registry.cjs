/* 动态壁纸基础层：协议登记、扩展名/配额常量、本机目录、token registry 与 URL/路径工具。 */
const { errorMessage } = require('./lib/errors.cjs')
const { app, protocol } = require('electron')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const SCHEMES = [
  {
    scheme: 'wall-asset',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
  {
    scheme: 'wall-project',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]
// 必须在 app ready 之前登记；wallpaper.cjs 在 main.cjs 顶部 require，时机会自然满足。
protocol.registerSchemesAsPrivileged(SCHEMES)

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.heic', '.heif'])
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv'])
const LIVE_EXTS = new Set(['.livp'])
const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024
const MAX_IMAGE_BYTES = 64 * 1024 * 1024
const MAX_UNZIP_BYTES = 512 * 1024 * 1024
const MAX_PROJECT_JSON_BYTES = 256 * 1024
const MAX_PROJECT_DIRS = 160

/**
 * Wallpaper Engine 工程 project.json 的最小可读契约；其余字段由 WE 自己维护。
 * @typedef {{ type?: string, title?: string, file?: string, preview?: string, [key: string]: unknown }} WeProjectJson
 * @typedef {{ dir: string, projectFile: string }} ProjectDir
 * @typedef {{
 *   id: string,
 *   title: string,
 *   type: string,
 *   supported: boolean,
 *   reason?: string,
 *   entryUrl?: string|null,
 *   previewUrl?: string|null,
 *   lum?: number,
 *   source?: string
 * }} WeProject
 * @typedef {{ entries: string[], totalBytes: number, compressedBytes: number }} ZipMeta
 * @typedef {{ n?: string, l?: number, c?: number }} ZipEntry
 * @typedef {{ id: string, dir: string }} AssetDir
 */

const MIME = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
}

// Web 壁纸是用户从 Steam Workshop 选进来的第三方页面：允许它自己执行，但不允许联网。
const WALL_WEB_CSP = [
  "default-src 'self' wall-project: data: blob:",
  "script-src 'self' 'unsafe-inline' wall-project: data: blob:",
  "style-src 'self' 'unsafe-inline' wall-project: data: blob:",
  "img-src 'self' wall-project: data: blob:",
  "media-src 'self' wall-project: data: blob:",
  "font-src 'self' wall-project: data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ')

/** @type {Record<string, { root: string }> | null} */
let registry = null
/** @type {Buffer | null} */
let cachedTokenSecret = null

function wallpaperDir() {
  return path.join(app.getPath('userData'), app.isPackaged ? 'wallpapers' : 'dev-data/wallpapers')
}

function ensureWallpaperDir() {
  const dir = wallpaperDir()
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function tokenSecret() {
  // 进程内缓存：写盘失败时也不能每次调用都换 secret，否则已签发的壁纸 token 全部失效。
  if (cachedTokenSecret) return cachedTokenSecret
  const file = path.join(wallpaperDir(), 'we-token-secret')
  try {
    const buf = fs.readFileSync(file)
    if (buf.length >= 16) {
      cachedTokenSecret = buf
      return buf
    }
  } catch {}
  const buf = crypto.randomBytes(32)
  try {
    ensureWallpaperDir()
    fs.writeFileSync(file, buf, { mode: 0o600 })
  } catch (err) {
    // 只在本进程内保持稳定，明确记录原因；重启后旧 token 会失效。
    console.error('[星星Music] 壁纸 token secret 写入失败，重启后已有壁纸链接会失效:', errorMessage(err))
  }
  cachedTokenSecret = buf
  return buf
}

/**
 * @param {string} real
 */
function tokenForReal(real) {
  return crypto
    .createHmac('sha256', tokenSecret())
    .update(String(real).toLowerCase())
    .digest('hex')
    .slice(0, 16)
}

/**
 * @param {string} real
 */
function legacyTokenForReal(real) {
  return crypto.createHash('sha1').update(String(real).toLowerCase()).digest('hex').slice(0, 16)
}

function loadRegistry() {
  if (registry) return registry
  registry = {}
  let migrated = false
  const file = path.join(wallpaperDir(), 'we-registry.json')
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [token, value] of Object.entries(raw)) {
        if (
          /^[a-f0-9]{16}$/.test(token) &&
          value &&
          typeof value.root === 'string' &&
          path.isAbsolute(value.root)
        ) {
          let real
          try {
            real = fs.realpathSync(value.root)
          } catch {
            continue
          }
          // token 改为带本机密钥的 HMAC，渲染层无法按已知路径自行推导
          // 旧版 registry 的 SHA1 token 在首次加载时原地迁移，已保存的壁纸地址不失效。
          const expected = tokenForReal(real)
          if (expected === token) {
            registry[token] = { root: real }
          } else if (legacyTokenForReal(real) === token) {
            registry[expected] = { root: real }
            migrated = true
          } else {
            console.warn('[wallpaper] registry token 不匹配，丢弃:', token)
          }
        }
      }
    }
  } catch {}
  if (migrated) saveRegistry()
  return registry
}

function saveRegistry() {
  try {
    ensureWallpaperDir()
    const file = path.join(wallpaperDir(), 'we-registry.json')
    fs.writeFileSync(file, JSON.stringify(registry || {}), 'utf8')
  } catch (e) {
    console.error('[wallpaper] 工程索引写入失败:', errorMessage(e))
  }
}

/**
 * @param {string} root
 */
function tokenForRoot(root) {
  const reg = loadRegistry()
  let real
  try {
    real = fs.realpathSync(root)
  } catch {
    real = path.resolve(root)
  }
  // 同一工程目录复用已有 token，避免每次扫描都写 registry；不同目录不会撞 token。
  const existing = Object.entries(reg).find(([, value]) => value.root.toLowerCase() === real.toLowerCase())
  if (existing) return existing[0]
  const token = tokenForReal(real)
  reg[token] = { root: real }
  saveRegistry()
  return token
}

/**
 * @param {string} token
 * @param {string} root
 * @param {string} abs
 */
/**
 * @param {string} token
 * @param {string} root
 * @param {string} abs
 */
/**
 * @param {string} token
 * @param {string} root
 * @param {string} abs
 */
function projectUrl(token, root, abs) {
  const rel = path.relative(root, abs)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return 'wall-project://' + token + '/' + rel.split(path.sep).map(encodeURIComponent).join('/')
}

/**
 * @param {string} id
 * @param {string} name
 */
/**
 * @param {string} id
 * @param {string} name
 */
function assetUrl(id, name) {
  return 'wall-asset://' + id + '/' + encodeURIComponent(name)
}

/**
 * @param {string} root
 * @param {string} file
 */
/**
 * @param {string} root
 * @param {string} file
 */
function isWithin(root, file) {
  const rel = path.relative(path.resolve(root), path.resolve(file))
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/**
 * @param {string} name
 * @param {string} fallback
 */
function safeName(name, fallback = 'wallpaper') {
  let s = String(name || fallback)
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 80)
  s = Array.from(s)
    .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
    .join('')
  return s || fallback
}

/**
 * @param {string} file
 */
function extOf(file) {
  return path.extname(String(file || '')).toLowerCase()
}
/**
 * @param {string} file
 */
function isImage(file) {
  return IMAGE_EXTS.has(extOf(file))
}
/**
 * @param {string} file
 */
function isVideo(file) {
  return VIDEO_EXTS.has(extOf(file))
}

module.exports = {
  wallpaperDir,
  ensureWallpaperDir,
  loadRegistry,
  tokenForRoot,
  projectUrl,
  assetUrl,
  isWithin,
  safeName,
  extOf,
  isImage,
  isVideo,
  MIME,
  WALL_WEB_CSP,
  IMAGE_EXTS,
  VIDEO_EXTS,
  LIVE_EXTS,
  MAX_VIDEO_BYTES,
  MAX_IMAGE_BYTES,
  MAX_UNZIP_BYTES,
  MAX_PROJECT_JSON_BYTES,
  MAX_PROJECT_DIRS,
}
