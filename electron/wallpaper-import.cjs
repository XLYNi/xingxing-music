/* 动态壁纸本地导入：海报/亮度、素材目录、zip/livp 解包校验与视频复制。 */
const { errorMessage } = require('./lib/errors.cjs')
const { dialog, nativeImage } = require('electron')
const path = require('path')
const fsp = require('fs').promises
const crypto = require('crypto')
const { execFile } = require('child_process')
const { promisify } = require('util')
const {
  wallpaperDir,
  ensureWallpaperDir,
  assetUrl,
  safeName,
  extOf,
  isImage,
  isVideo,
  LIVE_EXTS,
  MAX_VIDEO_BYTES,
  MAX_IMAGE_BYTES,
  MAX_UNZIP_BYTES,
} = require('./wallpaper-registry.cjs')

const execFileAsync = promisify(execFile)

/** @typedef {{ entries: string[], totalBytes: number, compressedBytes: number }} ZipMeta */
/** @typedef {{ id: string, dir: string }} AssetDir */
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
module.exports = { importDynamicFiles, pickDynamic }
