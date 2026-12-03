/*
 * 动态壁纸后端：本地视频 / Live Photo / Wallpaper Engine 工程。边界：- 本地素材导入后复制到 userData/wallpapers/<assetId>/，渲染层只拿
 * wall-asset://。- Wallpaper Engine 工程不复制大文件，用 wall-project://<token>/<rel> 按工程目录读；token 只由扫描/手选产生，
 * 渲染层不能借此读任意路径。- WE 的 Scene / Application 没有可脱离 WE 的运行时，只返回“不支持直接播放”的说明。
 */
const { app, dialog, ipcMain, nativeImage, protocol } = require('electron')
const path = require('path')
const fs = require('fs')
const fsp = require('fs').promises
const crypto = require('crypto')
const { Readable } = require('stream')
const { execFile } = require('child_process')
const { promisify } = require('util')
const { pruneAssetDirs } = require('./lib/wallpaper-assets.cjs')

const execFileAsync = promisify(execFile)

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

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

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
let handlersRegistered = false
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

/**
 * @param {string} imagePath
 * @param {string} dir
 */
/**
 * @param {string} imagePath
 * @param {string} dir
 */
async function makePoster(imagePath, dir) {
  try {
    let img = await nativeImage.createThumbnailFromPath(imagePath, { width: 1920, height: 1080 })
    if (!img || img.isEmpty()) img = nativeImage.createFromPath(imagePath)
    if (!img || img.isEmpty()) return null
    const jpg = img.toJPEG(86)
    if (!jpg || !jpg.length) return null
    const out = path.join(dir, 'poster.jpg')
    await fsp.writeFile(out, jpg)
    return { file: out, lum: imageLuminance(img) }
  } catch {
    return null
  }
}

/**
 * @param {import("electron").NativeImage} img
 */
function imageLuminance(img) {
  try {
    const bmp = img.toBitmap()
    if (!bmp || !bmp.length) return 0.42
    const pixels = Math.floor(bmp.length / 4)
    const stride = Math.max(1, Math.floor(pixels / 2048)) * 4
    let sum = 0
    let n = 0
    for (let i = 0; i + 3 < bmp.length; i += stride) {
      // nativeImage.toBitmap 是 BGRA
      sum += (0.299 * bmp[i + 2] + 0.587 * bmp[i + 1] + 0.114 * bmp[i]) / 255
      n++
    }
    return n ? Math.min(1, Math.max(0, sum / n)) : 0.42
  } catch {
    return 0.42
  }
}

async function newAssetDir() {
  ensureWallpaperDir()
  const id = crypto.randomBytes(8).toString('hex')
  const dir = path.join(wallpaperDir(), id)
  await fsp.mkdir(dir, { recursive: true })
  return { id, dir }
}

/**
 * @param {string} file
 * @param {number} max
 */
/**
 * @param {string} file
 * @param {number} max
 */
async function checkFileSize(file, max) {
  const st = await fsp.stat(file)
  if (!st.isFile()) throw new Error('不是普通文件')
  if (st.size > max) throw new Error(`文件超过 ${Math.round(max / 1024 / 1024)}MB 上限`)
  return st
}

/**
 * @param {string} name
 */
function safeArchiveEntry(name) {
  const normalized = String(name || '')
    .replace(/\\/g, '/')
    .trim()
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false
  return !normalized.split('/').some((part) => part === '..')
}

/**
 * @param {string} root
 * @param {string} target
 */
/**
 * @param {string} root
 * @param {string} target
 */
function isInside(root, target) {
  const norm =
    process.platform === 'win32'
      ? /** @type {(s: string) => string} */ ((s) => s.toLowerCase())
      : /** @type {(s: string) => string} */ ((s) => s)
  const base = norm(path.resolve(root))
  const full = norm(path.resolve(target))
  return full === base || full.startsWith(base.endsWith(path.sep) ? base : base + path.sep)
}

/**
 * @param {string} archive
 */
async function listArchiveEntries(archive) {
  const { stdout } = await execFileAsync('tar.exe', ['-tf', archive], { windowsHide: true, timeout: 30000 })
  return String(stdout || '')
    .split(/\r?\n/)
    .filter(Boolean)
}

// 读 zip 条目时同时拿解压后长度，拒绝 zip 炸弹；不再只列文件名。
/**
 * @param {string} zip
 */
async function inspectZip(zip) {
  const psQuote = /** @type {(s: string) => string} */ ((s) => "'" + String(s).replace(/'/g, "''") + "'")
  const command = [
    'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
    `$z=[System.IO.Compression.ZipFile]::OpenRead(${psQuote(zip)});`,
    'try {',
    '  $e=@($z.Entries | ForEach-Object { [pscustomobject]@{ n=$_.FullName; l=$_.Length; c=$_.CompressedLength } });',
    '  $e | ConvertTo-Json -Compress',
    '} finally { $z.Dispose() }',
  ].join(' ')
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', command],
    {
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 16 * 1024 * 1024,
    },
  )
  const raw = String(stdout || '').trim()
  if (!raw) return { entries: [], totalBytes: 0, compressedBytes: 0 }
  let list
  try {
    list = JSON.parse(raw)
  } catch {
    throw new Error('实况图包条目读取失败')
  }
  const items = Array.isArray(list) ? list : [list]
  const entries = items.map((e) => String(e.n || '')).filter(Boolean)
  const totalBytes = items.reduce((n, e) => n + (Number(e.l) || 0), 0)
  const compressedBytes = items.reduce((n, e) => n + (Number(e.c) || 0), 0)
  return { entries, totalBytes, compressedBytes }
}

/**
 * @param {ZipMeta} meta
 */
function assertZipNotBomb(meta) {
  if (meta.totalBytes > MAX_UNZIP_BYTES) throw new Error('实况图包解压后体积异常')
  if (
    meta.totalBytes > MAX_IMAGE_BYTES &&
    meta.compressedBytes > 0 &&
    meta.totalBytes / meta.compressedBytes > 100
  ) {
    throw new Error('实况图包压缩比异常')
  }
}

/**
 * @param {string} archive
 * @param {string} dir
 */
/**
 * @param {string} archive
 * @param {string} dir
 */
async function extractLivp(archive, dir) {
  const extracted = path.join(dir, 'package')
  await fsp.mkdir(extracted, { recursive: true })
  let ok = false
  try {
    // 解压前先读 zip 元数据：拒绝绝对路径/..，并限制解压总量与压缩比。
    const meta = await inspectZip(archive)
    assertZipNotBomb(meta)
    const entries = await listArchiveEntries(archive)
    if (!meta.entries.every(safeArchiveEntry) || !entries.every(safeArchiveEntry)) {
      throw new Error('实况图包包含非法路径（绝对路径或 ..）')
    }
    await execFileAsync('tar.exe', ['-xf', archive, '-C', extracted], { windowsHide: true, timeout: 30000 })
    ok = true
  } catch (err) {
    if (/非法路径|体积异常|压缩比异常|条目读取失败/.test(errorMessage(err))) throw err
  }
  if (!ok) {
    // Windows 没有 tar 时退回 PowerShell；.livp 实际是 zip，先复制成 .zip 再解。
    const zip = path.join(dir, 'package.zip')
    try {
      await fsp.copyFile(archive, zip)
      const psQuote = /** @type {(s: string) => string} */ ((s) => "'" + String(s).replace(/'/g, "''") + "'")
      const meta = await inspectZip(zip)
      assertZipNotBomb(meta)
      if (!meta.entries.every(safeArchiveEntry)) throw new Error('实况图包包含非法路径（绝对路径或 ..）')
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Expand-Archive -LiteralPath ${psQuote(zip)} -DestinationPath ${psQuote(extracted)} -Force`,
        ],
        { windowsHide: true, timeout: 30000 },
      )
      ok = true
    } catch (err) {
      try {
        await fsp.rm(zip, { force: true })
      } catch {}
      if (/非法路径|体积异常|压缩比异常|条目读取失败/.test(errorMessage(err))) throw err
    }
  }
  if (!ok) throw new Error('实况图包解不开，请确认是完整的 .livp 文件')
  // 解压后再按 realpath 校验：拒绝符号链接和任何跳出解包目录的文件。
  const checkTree = /** @type {(d: string, depth: number) => Promise<void>} */ (
    async (d, depth) => {
      if (depth > 6) throw new Error('实况图包目录层级异常')
      const entries = await fsp.readdir(d, { withFileTypes: true })
      for (const e of entries) {
        const full = path.join(d, e.name)
        if (e.isSymbolicLink()) throw new Error('实况图包包含符号链接')
        const real = await fsp.realpath(full)
        if (!isInside(extracted, real)) throw new Error('实况图包包含越界路径')
        if (e.isDirectory()) await checkTree(full, depth + 1)
      }
    }
  )
  await checkTree(extracted, 0)
  /** @type {string[]} */
  const files = []
  const walk = /** @type {(d: string, depth: number) => Promise<void>} */ (
    async (d, depth) => {
      if (depth > 2) return
      let entries = []
      try {
        entries = await fsp.readdir(d, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        const full = path.join(d, e.name)
        if (e.isDirectory()) await walk(full, depth + 1)
        else if (e.isFile()) files.push(full)
      }
    }
  )
  await walk(extracted, 0)
  return { extracted, files }
}

/**
 * @param {string[]} files
 * @param {string} [titleHint]
 * @param {AssetDir|null} [presetAsset]
 */
/**
 * @param {string[]} files
 * @param {string} [titleHint]
 * @param {AssetDir|null} [presetAsset]
 */
async function makeLiveFromFiles(files, titleHint, presetAsset = null) {
  const images = files.filter(isImage)
  const videos = files.filter(isVideo)
  if (!videos.length) throw new Error('实况图里没有找到视频')
  if (videos.length !== 1) throw new Error('实况图里有多个视频，无法确定用哪一个')
  const video = videos[0]
  await checkFileSize(video, MAX_VIDEO_BYTES)
  if (images.length) await checkFileSize(images[0], MAX_IMAGE_BYTES)
  const asset = presetAsset || (await newAssetDir())
  const title = safeName(titleHint || path.basename(video, path.extname(video)))
  const videoName = 'motion' + extOf(video)
  await fsp.copyFile(video, path.join(asset.dir, videoName))
  let poster = null
  let lum = 0.42
  if (images.length) {
    const p = await makePoster(images[0], asset.dir)
    if (p) {
      poster = assetUrl(asset.id, 'poster.jpg')
      lum = p.lum
    }
  }
  return {
    ok: true,
    kind: 'live',
    title,
    url: assetUrl(asset.id, videoName),
    poster,
    lum,
    source: 'local',
  }
}

/**
 * @param {string} file
 */
async function makeVideoFromFile(file) {
  await checkFileSize(file, MAX_VIDEO_BYTES)
  const asset = await newAssetDir()
  const name = 'motion' + extOf(file)
  try {
    await fsp.copyFile(file, path.join(asset.dir, name))
  } catch (err) {
    try {
      await fsp.rm(asset.dir, { recursive: true, force: true })
    } catch {}
    throw err
  }
  return {
    ok: true,
    kind: 'video',
    title: safeName(path.basename(file, path.extname(file))),
    url: assetUrl(asset.id, name),
    poster: null,
    lum: 0.36,
    source: 'local',
  }
}

/**
 * @param {string[]} files
 * @param {string} [titleHint]
 */
/**
 * @param {string[]} files
 * @param {string} [titleHint]
 */
async function importDynamicFiles(files, titleHint) {
  if (files.length === 1 && LIVE_EXTS.has(extOf(files[0]))) {
    const archive = files[0]
    await checkFileSize(archive, MAX_VIDEO_BYTES)
    const asset = await newAssetDir()
    let extracted = null
    try {
      const pkg = await extractLivp(archive, asset.dir)
      extracted = pkg.extracted
      return await makeLiveFromFiles(
        pkg.files,
        titleHint || path.basename(archive, path.extname(archive)),
        asset,
      )
    } catch (err) {
      // 导入失败不能留下空/半成品素材目录。
      try {
        await fsp.rm(asset.dir, { recursive: true, force: true })
      } catch {}
      throw err
    } finally {
      if (extracted) {
        // 只保留复制出来的 motion/poster；解包目录可能含大量工程资源
        try {
          await fsp.rm(extracted, { recursive: true, force: true })
        } catch {}
      }
      // PowerShell 回退会生成 package.zip；无论成功失败都不能留在素材目录。
      try {
        await fsp.rm(path.join(asset.dir, 'package.zip'), { force: true })
      } catch {}
    }
  }
  const videos = files.filter(isVideo)
  const images = files.filter(isImage)
  if (videos.length === 0) throw new Error('请选择视频，或选择 Live Photo 的照片 + 视频')
  if (videos.length > 1) throw new Error('一次只能选择一段视频')
  if (images.length > 0)
    return makeLiveFromFiles(
      [videos[0], images[0]],
      titleHint || path.basename(videos[0], path.extname(videos[0])),
    )
  return makeVideoFromFile(videos[0])
}

/**
 * @param {() => import("electron").BrowserWindow | null} getWindow
 */
async function pickDynamic(getWindow) {
  const win = getWindow()
  /** @type {import('electron').OpenDialogOptions} */
  const openOptions = {
    title: '选择动态壁纸',
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: '动态壁纸 / 实况图',
        extensions: [
          'mp4',
          'webm',
          'mov',
          'm4v',
          'ogv',
          'livp',
          'jpg',
          'jpeg',
          'png',
          'webp',
          'avif',
          'heic',
          'heif',
        ],
      },
      { name: '视频', extensions: ['mp4', 'webm', 'mov', 'm4v', 'ogv'] },
      { name: '实况图包', extensions: ['livp'] },
      { name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'heic', 'heif'] },
    ],
  }
  const result = win
    ? await dialog.showOpenDialog(win, openOptions)
    : await dialog.showOpenDialog(openOptions)
  if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true }
  try {
    return await importDynamicFiles(result.filePaths)
  } catch (e) {
    return { ok: false, msg: errorMessage(e) || '导入动态壁纸失败' }
  }
}

// ---------- Wallpaper Engine 工程扫描 ----------

/**
 * @param {unknown} p
 */
function unescapeVdfPath(p) {
  // VDF 里的路径是双反斜杠；先还原成 Windows 路径
  return String(p || '').replace(/\\\\/g, '\\')
}

/**
 * @param {string} vdfText
 */
function parseLibraryPaths(vdfText) {
  const paths = []
  const re = /"path"\s+"([^"]+)"/gi
  let m
  while ((m = re.exec(vdfText))) {
    const p = unescapeVdfPath(m[1])
    if (p) paths.push(p)
  }
  return paths
}

async function steamRoots() {
  /** @type {string[]} */
  const roots = []
  /** @type {(p: string|null|undefined) => Promise<void>} */
  const add = async (p) => {
    if (!p) return
    const resolved = path.resolve(p)
    if (roots.some((x) => x.toLowerCase() === resolved.toLowerCase())) return
    try {
      await fsp.access(resolved)
    } catch {
      return
    }
    roots.push(resolved)
  }
  await add(path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam'))
  await add(path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Steam'))
  await add(path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Steam'))
  // 改用异步 execFile，避免注册表查询阻塞主进程事件循环。
  try {
    const { stdout } = await execFileAsync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
      { windowsHide: true, encoding: 'utf8', timeout: 2500 },
    )
    const line = String(stdout || '')
      .split(/\r?\n/)
      .find((x) => /SteamPath\s+REG_SZ/i.test(x))
    const m = line && line.match(/SteamPath\s+REG_SZ\s+(.+)$/i)
    if (m) await add(unescapeVdfPath(m[1].trim()))
  } catch {}
  for (const root of roots.slice()) {
    try {
      const vdf = await fsp.readFile(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8')
      for (const lib of parseLibraryPaths(vdf)) await add(lib)
    } catch {}
  }
  return roots
}

/**
 * @param {string} root
 * @param {number} depth
 * @param {number} limit
 */
async function findProjectDirs(root, depth = 0, limit = MAX_PROJECT_DIRS) {
  // 除工程数上限外，再限制总目录数与总耗时，误选盘符根目录不会扫几分钟。
  const MAX_DIRS = 5000
  const DEADLINE = Date.now() + 8000
  let dirs = 0
  let truncated = false
  /** @type {ProjectDir[] & { truncated?: boolean }} */
  const found = []
  const seen = new Set()
  const walk = /** @type {(dir: string, level: number) => Promise<void>} */ (
    async (dir, level) => {
      if (found.length >= limit || dirs >= MAX_DIRS || Date.now() > DEADLINE) {
        truncated = true
        return
      }
      let real
      try {
        real = await fsp.realpath(dir)
      } catch {
        return
      }
      if (seen.has(real.toLowerCase())) return
      seen.add(real.toLowerCase())
      dirs++
      const projectFile = path.join(dir, 'project.json')
      try {
        const st = await fsp.stat(projectFile)
        if (st.isFile()) {
          found.push({ dir: real, projectFile })
          return
        }
      } catch {}
      if (level > 3) return
      let entries = []
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (e.isDirectory()) await walk(path.join(dir, e.name), level + 1)
        if (found.length >= limit || dirs >= MAX_DIRS || Date.now() > DEADLINE) {
          truncated = true
          break
        }
      }
    }
  )
  await walk(root, depth)
  found.truncated = truncated
  return found
}

/**
 * @param {string} dir
 * @param {string[]} exts
 */
/**
 * @param {string} dir
 * @param {Set<string>} exts
 */
async function firstFile(dir, exts) {
  let entries = []
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const e of entries) {
    if (!e.isFile()) continue
    if (exts.has(extOf(e.name))) return path.join(dir, e.name)
  }
  return null
}

/**
 * @param {string} dir
 */
async function projectInfo(dir) {
  let data
  try {
    // project.json 只是壁纸工程元数据，不允许用超大 JSON 占满主进程内存。
    const st = await fsp.stat(path.join(dir, 'project.json'))
    if (!st.isFile() || st.size > MAX_PROJECT_JSON_BYTES) return null
    let raw = await fsp.readFile(path.join(dir, 'project.json'), 'utf8')
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1)
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  const type = String(data.type || 'unknown').toLowerCase()
  const title =
    String(data.title || path.basename(dir))
      .trim()
      .slice(0, 160) || path.basename(dir)
  let file = typeof data.file === 'string' ? data.file : ''
  let entry = file ? path.resolve(dir, file) : null
  if (entry && !isWithin(dir, entry)) entry = null
  if (type === 'video' && (!entry || !isVideo(entry))) entry = await firstFile(dir, VIDEO_EXTS)
  if (type === 'web' && (!entry || !extOf(entry).match(/^\.(html?|htm)$/))) {
    entry = path.join(dir, 'index.html')
    if (!isWithin(dir, entry) || !fs.existsSync(entry))
      entry = await firstFile(dir, new Set(['.html', '.htm']))
  }
  let preview = typeof data.preview === 'string' ? path.resolve(dir, data.preview) : null
  if (preview && !isWithin(dir, preview)) preview = null
  if (!preview || !fs.existsSync(preview)) {
    preview = await firstFile(dir, new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif']))
  }
  const supported = type === 'video' || type === 'web'
  if (!supported) {
    return {
      id: crypto.createHash('sha1').update(dir.toLowerCase()).digest('hex').slice(0, 16),
      title,
      type,
      supported,
      reason: type === 'scene' ? 'Scene 工程只能由 Wallpaper Engine 渲染' : '该类型不能内嵌播放',
    }
  }
  if (!entry || !fs.existsSync(entry)) {
    return {
      id: crypto.createHash('sha1').update(dir.toLowerCase()).digest('hex').slice(0, 16),
      title,
      type,
      supported: false,
      reason: '找不到可播放的入口文件',
    }
  }
  const token = tokenForRoot(dir)
  const entryUrl = projectUrl(token, dir, entry)
  const previewUrl = preview ? projectUrl(token, dir, preview) : null
  return { id: token, title, type, supported: true, entryUrl, previewUrl, lum: 0.42, source: 'we' }
}

/**
 * @param {string[]} roots
 */
async function scanRoots(roots) {
  const projectDirs = []
  let truncated = false
  for (const root of roots) {
    if (!root) continue
    const isWorkshop = /431960$/i.test(root)
    if (isWorkshop) {
      let entries = []
      try {
        entries = await fsp.readdir(root, { withFileTypes: true })
      } catch {
        continue
      }
      for (const e of entries.slice(0, 5000)) {
        if (!e.isDirectory()) continue
        const dir = path.join(root, e.name)
        if (fs.existsSync(path.join(dir, 'project.json')))
          projectDirs.push({ dir, projectFile: path.join(dir, 'project.json') })
        if (projectDirs.length >= MAX_PROJECT_DIRS) {
          truncated = true
          break
        }
      }
    } else {
      // projects 根目录本身可能就是某个工程，也可能包含 myprojects/defaultprojects
      const found = await findProjectDirs(root, 0)
      if (found.truncated) truncated = true
      projectDirs.push(...found)
    }
  }
  const projects = []
  const seen = new Set()
  let unsupportedCount = 0
  for (const p of projectDirs) {
    let key = p.dir.toLowerCase()
    try {
      key = (await fsp.realpath(p.dir)).toLowerCase()
    } catch {}
    if (seen.has(key)) continue
    seen.add(key)
    const info = await projectInfo(p.dir)
    if (!info) continue
    if (info.supported) projects.push(info)
    else unsupportedCount++
  }
  projects.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'))
  return { projects, unsupportedCount, projectDirs: projectDirs.length, truncated }
}

/** @param {{ root?: string }} [opts] */
async function scanWallpaperEngine(opts = {}) {
  const manualRoot = typeof opts?.root === 'string' && path.isAbsolute(opts.root) ? opts.root : null
  let roots = []
  if (manualRoot) {
    roots = [manualRoot]
  } else {
    const steam = await steamRoots()
    for (const root of steam) {
      const weProjects = path.join(root, 'steamapps', 'common', 'wallpaper_engine', 'projects')
      if (fs.existsSync(weProjects)) roots.push(weProjects)
      const workshop = path.join(root, 'steamapps', 'workshop', 'content', '431960')
      if (fs.existsSync(workshop)) roots.push(workshop)
    }
    if (roots.length === 0) {
      return {
        ok: true,
        projects: [],
        unsupportedCount: 0,
        roots: 0,
        msg: '没有找到 Steam / Wallpaper Engine，可手动选择工程文件夹',
      }
    }
  }
  const result = await scanRoots(roots)
  return {
    ok: true,
    ...result,
    roots: roots.length,
    msg: result.projects.length
      ? ''
      : '没有找到可直接导入的 Wallpaper Engine 工程；Scene 工程需要先在 WE 中录成视频',
  }
}

/**
 * @param {() => import("electron").BrowserWindow | null} getWindow
 */
async function pickWeFolder(getWindow) {
  const win = getWindow()
  /** @type {import('electron').OpenDialogOptions} */
  const openOptions = {
    title: '选择 Wallpaper Engine 工程文件夹',
    properties: ['openDirectory'],
  }
  const result = win
    ? await dialog.showOpenDialog(win, openOptions)
    : await dialog.showOpenDialog(openOptions)
  if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true }
  try {
    const res = await scanWallpaperEngine({ root: result.filePaths[0] })
    return { ...res, msg: res.projects.length ? '' : '这个文件夹里没有可导入的 project.json' }
  } catch (e) {
    return { ok: false, msg: errorMessage(e) || '扫描工程失败' }
  }
}

// ---------- 自定义协议 ----------

/**
 * @param {string} file
 * @param {Request} request
 * @param {boolean} webDoc
 * @param {boolean} noStore
 * @param {string | null} [root]
 */
/**
 * @param {string} file
 * @param {Request} request
 * @param {boolean} webDoc
 * @param {boolean} noStore
 * @param {string | null} [root]
 */
async function serveFile(file, request, webDoc = false, noStore = false, root = null) {
  let realFile
  try {
    realFile = await fsp.realpath(file)
    if (root) {
      const realRoot = await fsp.realpath(root)
      if (!isWithin(realRoot, realFile)) return new Response(null, { status: 403 })
    }
  } catch {
    return new Response(null, { status: 404 })
  }
  let st
  try {
    st = await fsp.stat(realFile)
  } catch {
    return new Response(null, { status: 404 })
  }
  if (!st.isFile()) return new Response(null, { status: 404 })
  // MIME/CSP 按真实文件类型判断，防止扩展名伪装或符号链接把 HTML 当媒体返回。
  const realExt = extOf(realFile)
  const type = /** @type {Record<string, string>} */ (MIME)[realExt] || 'application/octet-stream'
  const isHtml = realExt === '.html' || realExt === '.htm'
  /** @type {Record<string, string>} */
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    // wall-project 的 URL 不带内容版本，工程更新后同 URL 会命中旧缓存
    // 工程资源全部 no-store，普通壁纸资源仍允许短缓存。
    'Cache-Control': webDoc || noStore || isHtml ? 'no-store' : 'private, max-age=3600',
  }
  if (webDoc || isHtml) headers['Content-Security-Policy'] = WALL_WEB_CSP
  const range = request.headers.get('range')
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim())
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : null
    let end = m[2] ? Number(m[2]) : null
    if (start == null) {
      const n = Math.min(end || 0, st.size)
      start = Math.max(0, st.size - n)
      end = st.size - 1
    } else if (end == null || end >= st.size) {
      end = st.size - 1
    }
    if (start >= st.size || start > end) {
      return new Response(null, {
        status: 416,
        headers: { ...headers, 'Content-Range': `bytes */${st.size}` },
      })
    }
    const stream = fs.createReadStream(realFile, { start, end })
    // Node 的 ReadableStream 与 DOM BodyInit 在类型层是两套声明；运行时 Electron 的 Response 直接接受 Web Stream。
    const body = /** @type {BodyInit} */ (/** @type {unknown} */ (Readable.toWeb(stream)))
    return new Response(body, {
      status: 206,
      headers: {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Content-Length': String(end - start + 1),
      },
    })
  }
  const body = /** @type {BodyInit} */ (
    /** @type {unknown} */ (Readable.toWeb(fs.createReadStream(realFile)))
  )
  return new Response(body, {
    status: 200,
    headers: { ...headers, 'Content-Length': String(st.size) },
  })
}

/**
 * @param {Request} request
 */
function decodeRequestPath(request) {
  try {
    return decodeURIComponent(new URL(request.url).pathname.replace(/^\//, '')).replace(/\\/g, '/')
  } catch {
    return null
  }
}

/**
 * @param {Request} request
 */
async function handleAsset(request) {
  let u
  try {
    u = new URL(request.url)
  } catch {
    return new Response(null, { status: 400 })
  }
  if (!/^[a-f0-9]{16}$/.test(u.hostname)) return new Response(null, { status: 403 })
  const rel = decodeRequestPath(request)
  if (!rel) return new Response(null, { status: 400 })
  const dir = path.join(wallpaperDir(), u.hostname)
  const file = path.resolve(dir, rel)
  if (!isWithin(dir, file)) return new Response(null, { status: 403 })
  return serveFile(file, request, false, false, dir)
}

/**
 * @param {Request} request
 */
async function handleProject(request) {
  let u
  try {
    u = new URL(request.url)
  } catch {
    return new Response(null, { status: 400 })
  }
  const reg = loadRegistry()
  const info = reg[u.hostname]
  if (!info) return new Response(null, { status: 404 })
  const root = info.root
  const rel = decodeRequestPath(request)
  if (!rel) return new Response(null, { status: 400 })
  const file = path.resolve(root, rel)
  if (!isWithin(root, file)) return new Response(null, { status: 403 })
  return serveFile(file, request, extOf(file) === '.html' || extOf(file) === '.htm', true, root)
}

// 动态壁纸 asset 由渲染层 localStorage 引用。切换壁纸后只保留当前 URL 里的
// 16 位 asset id，其余本地导入目录全部回收；Wallpaper Engine 工程指向原目录，
// 不复制到 wallpaperDir，因此不会被这里误删。
/**
 * @param {string[]} activeIds
 */
async function pruneAssets(activeIds) {
  ensureWallpaperDir()
  return pruneAssetDirs(wallpaperDir(), activeIds)
}

/**
 * @param {() => import("electron").BrowserWindow | null} getWindow
 * @param {{ isMainContentSender?: (event: import('electron').IpcMainInvokeEvent) => boolean }} [p1]
 */
function register(getWindow, { isMainContentSender } = {}) {
  if (handlersRegistered) return
  handlersRegistered = true
  loadRegistry()
  protocol.handle('wall-asset', handleAsset)
  protocol.handle('wall-project', handleProject)
  ipcMain.handle('wallpaper-pick-dynamic', (event) =>
    typeof isMainContentSender === 'function' && !isMainContentSender(event)
      ? { ok: false, canceled: true }
      : pickDynamic(getWindow),
  )
  // IPC 不接受渲染层传来的任意 root。手动 root 只能来自主进程 dialog（pickWeFolder）
  // 常规扫描只走 Steam 安装目录，避免把 8 秒目录遍历能力暴露成任意盘符探测器。
  ipcMain.handle('wallpaper-scan-we', (event, { opts } = {}) => {
    if (typeof isMainContentSender === 'function' && !isMainContentSender(event)) {
      return { ok: false, projects: [], unsupportedCount: 0, roots: 0, msg: '无权访问' }
    }
    if (opts && typeof opts === 'object' && Object.prototype.hasOwnProperty.call(opts, 'root')) {
      return {
        ok: false,
        projects: [],
        unsupportedCount: 0,
        roots: 0,
        msg: '请通过“选择 Wallpaper Engine 文件夹”入口扫描',
      }
    }
    return scanWallpaperEngine({})
  })
  ipcMain.handle('wallpaper-pick-we-folder', (event) =>
    typeof isMainContentSender === 'function' && !isMainContentSender(event)
      ? { ok: false, canceled: true }
      : pickWeFolder(getWindow),
  )
  ipcMain.handle('wallpaper-prune-assets', (event, { activeIds } = {}) =>
    typeof isMainContentSender === 'function' && !isMainContentSender(event)
      ? { ok: false, msg: '无权访问' }
      : pruneAssets(activeIds),
  )
}

module.exports = { register, scanWallpaperEngine, importDynamicFiles, pruneAssets }
