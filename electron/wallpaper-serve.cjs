/* 动态壁纸协议与 IPC：wall-asset / wall-project 读取、Range 响应、素材回收与入口注册。 */
const { ipcMain, protocol } = require('electron')
const path = require('path')
const fs = require('fs')
const fsp = require('fs').promises
const { Readable } = require('stream')
const { pruneAssetDirs } = require('./lib/wallpaper-assets.cjs')
const {
  wallpaperDir,
  ensureWallpaperDir,
  loadRegistry,
  isWithin,
  extOf,
  MIME,
  WALL_WEB_CSP,
} = require('./wallpaper-registry.cjs')
const { pickDynamic } = require('./wallpaper-import.cjs')
const { scanWallpaperEngine, pickWeFolder } = require('./wallpaper-engine.cjs')

let handlersRegistered = false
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

module.exports = { register, pruneAssets }
