/* Wallpaper Engine 工程扫描：Steam 库定位、project.json 解析、入口/预览校验与手动选目录。 */
const { errorMessage } = require('./lib/errors.cjs')
const { dialog } = require('electron')
const path = require('path')
const fs = require('fs')
const fsp = require('fs').promises
const crypto = require('crypto')
const { execFile } = require('child_process')
const { promisify } = require('util')
const {
  tokenForRoot,
  projectUrl,
  isWithin,
  extOf,
  isVideo,
  VIDEO_EXTS,
  MAX_PROJECT_JSON_BYTES,
  MAX_PROJECT_DIRS,
} = require('./wallpaper-registry.cjs')

const execFileAsync = promisify(execFile)

/**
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
 */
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
module.exports = { scanWallpaperEngine, pickWeFolder }
