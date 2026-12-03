/*
 * 本地曲库监听：对设置页登记的真实文件夹做初始扫描 + 增量监听。只负责把“新增/修改过的音频”解析成曲目并通知渲染层，曲库合并与持久化仍走
 * useLocalLibrary 的唯一写入口；删除磁盘文件不会自动删曲库记录（避免误删用户数据）。
 */
const { dialog } = require('electron')
const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const { enrichAudioFiles } = require('../audioMetadata.cjs')
const { rememberLocalAudioPaths } = require('../net/protocols.cjs')
const trustedPaths = require('./trusted-paths.cjs')

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.flac',
  '.m4a',
  '.m4b',
  '.aac',
  '.ogg',
  '.wma',
  '.opus',
  '.aiff',
  '.aif',
])
const MAX_DEPTH = 12
const MAX_FILES = 20000
const SCAN_BUDGET_MS = 8000
const DEBOUNCE_MS = 900

/** @typedef {{ path: string, name: string, mtimeMs: number, size: number }} AudioFileCandidate */
/** @typedef {{ mtimeMs: number, size: number }} KnownFile */
/** @typedef {{ getMainWindow?: () => import('electron').BrowserWindow|null, isMainContentSender: (event: import('electron').IpcMainEvent|import('electron').IpcMainInvokeEvent) => boolean, getFolders?: () => string[] }} LibraryWatchOptions */

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/** @type {string[]} */
let folders = []
/** @type {Map<string, fs.FSWatcher>} */
let watchers = new Map()
/** @type {Map<string, KnownFile>} */
let known = new Map()
/** @type {NodeJS.Timeout|null} */
let scanTimer = null
let scanning = false
let rescanQueued = false
/** @type {() => import('electron').BrowserWindow | null} */
let getMainWindow = () => null

/**
 * @param {string} channel
 * @param {unknown} payload
 */
/**
 * @param {string} channel
 * @param {unknown} payload
 */
function send(channel, payload) {
  try {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) return
    win.webContents.send(channel, payload)
  } catch {}
}

/**
 * @param {string} name
 */
function isAudioName(name) {
  return AUDIO_EXTENSIONS.has(path.extname(String(name || '')).toLowerCase())
}

/**
 * @param {string} root
 */
async function scanFolder(root) {
  /** @type {AudioFileCandidate[]} */
  const found = []
  const visited = new Set()
  const deadline = Date.now() + SCAN_BUDGET_MS
  let complete = true
  const walk = /** @type {(dir: string, depth: number) => Promise<void>} */ (
    async (dir, depth) => {
      if (depth > MAX_DEPTH) {
        complete = false
        return
      }
      if (Date.now() > deadline || found.length >= MAX_FILES) {
        complete = false
        return
      }
      let real
      try {
        real = await fsp.realpath(dir)
      } catch {
        // 扫描期间被删除/无权限：这是真实缺失，不算“扫描被截断”。
        return
      }
      if (visited.has(real)) return
      visited.add(real)
      let entries = []
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (Date.now() > deadline || found.length >= MAX_FILES) {
          complete = false
          return
        }
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(full, depth + 1)
          continue
        }
        if (!entry.isFile() || !isAudioName(entry.name)) continue
        let stat
        try {
          stat = await fsp.stat(full)
        } catch {
          continue
        }
        found.push({ path: full, name: entry.name, mtimeMs: stat.mtimeMs, size: stat.size })
      }
    }
  )
  await walk(root, 0)
  return { found, complete }
}

/**
 * @param {string} folder
 * @param {string} filePath
 */
function isInside(folder, filePath) {
  const norm =
    process.platform === 'win32'
      ? /** @type {(s: string) => string} */ ((s) => s.toLowerCase())
      : /** @type {(s: string) => string} */ ((s) => s)
  const f = norm(folder)
  const p = norm(filePath)
  return p === f || p.startsWith(f.endsWith(path.sep) ? f : f + path.sep)
}

/**
 * @param {unknown} reason
 * @param {boolean} force
 */
async function runScan(reason, force) {
  if (scanning) {
    rescanQueued = true
    return { ok: true, queued: true }
  }
  scanning = true
  try {
    const changed = []
    const seenPaths = new Set()
    let complete = true
    for (const root of folders) {
      const scan = await scanFolder(root)
      const files = scan.found
      if (!scan.complete) complete = false
      for (const file of files) {
        seenPaths.add(file.path)
        const prev = known.get(file.path)
        if (force || !prev || prev.mtimeMs !== file.mtimeMs || prev.size !== file.size) {
          changed.push(file)
        }
        known.set(file.path, { mtimeMs: file.mtimeMs, size: file.size })
      }
    }
    // 扫描完整时做磁盘对账：文件被删除/改名/移出监听目录后，known 与曲库
    // 都不能继续留着旧路径，否则会出现“同一首歌两个记录”。
    const removed = []
    if (complete) {
      for (const knownPath of known.keys()) {
        if (!seenPaths.has(knownPath)) removed.push(knownPath)
      }
      for (const p of removed) known.delete(p)
    }
    if (!changed.length) {
      if (removed.length) send('library-watch-files', { files: [], removed, reason })
      send('library-watch-status', { done: true, changed: 0, reason })
      return { ok: true, changed: 0, removed: removed.length }
    }
    rememberLocalAudioPaths(changed.map((file) => file.path))
    send('library-watch-status', {
      done: false,
      parsing: true,
      changed: changed.length,
      total: changed.length,
      reason,
    })
    const files = await enrichAudioFiles(
      changed,
      /** @type {(progress: { parsed: number, total: number }) => void} */ (
        ({ parsed, total }) => {
          send('library-watch-status', {
            done: false,
            parsing: true,
            parsed,
            total,
            changed: changed.length,
            reason,
          })
        }
      ),
      { maxMs: 30000 },
    )
    send('library-watch-files', { files, removed, reason })
    send('library-watch-status', { done: true, changed: files.length, removed: removed.length, reason })
    return { ok: true, changed: files.length }
  } catch (err) {
    send('library-watch-status', { done: true, error: errorMessage(err), reason })
    return { ok: false, msg: errorMessage(err) }
  } finally {
    scanning = false
    if (rescanQueued) {
      rescanQueued = false
      scheduleScan('queued')
    }
  }
}

/**
 * @param {unknown} reason
 */
function scheduleScan(reason) {
  if (scanTimer) clearTimeout(scanTimer)
  scanTimer = setTimeout(() => {
    scanTimer = null
    void runScan(reason, false)
  }, DEBOUNCE_MS)
}

/**
 * @param {string} folder
 */
function closeWatcher(folder) {
  const watcher = watchers.get(folder)
  if (!watcher) return
  try {
    watcher.close()
  } catch {}
  watchers.delete(folder)
}

/**
 * @param {string} folder
 */
function watchFolder(folder) {
  if (watchers.has(folder)) return
  try {
    const watcher = fs.watch(folder, { recursive: true }, (_event, filename) => {
      if (filename && !isAudioName(filename)) return
      scheduleScan('change')
    })
    watcher.on('error', (err) => {
      closeWatcher(folder)
      send('library-watch-status', {
        done: true,
        error: `监听中断：${errorMessage(err)}`,
        folder,
      })
    })
    watchers.set(folder, watcher)
  } catch (err) {
    send('library-watch-status', {
      done: true,
      error: `无法监听 ${folder}：${errorMessage(err)}`,
      folder,
    })
  }
}

/**
 * @param {string} folder
 */
function pathKey(folder) {
  const s = path.normalize(String(folder || ''))
  return process.platform === 'win32' ? s.toLowerCase() : s
}

/**
 * @param {string[]} next
 */
async function applyFolders(next) {
  const clean = []
  const seen = new Set()
  for (const raw of Array.isArray(next) ? next : []) {
    if (typeof raw !== 'string') continue
    const folder = path.normalize(raw.trim())
    if (!folder || !path.isAbsolute(folder)) continue
    const key = pathKey(folder)
    if (seen.has(key)) continue
    seen.add(key)
    clean.push(folder)
  }
  const cleanKeys = new Set(clean.map((folder) => pathKey(folder)))
  for (const folder of [...watchers.keys()]) {
    if (!cleanKeys.has(pathKey(folder))) closeWatcher(folder)
  }
  folders = clean
  // 取消监听某个目录后，它的 known 记录必须丢弃；否则重新加入同名目录时
  // 旧 mtime 会让已变化的文件被当成“未变化”而漏扫。
  known = new Map([...known].filter(([filePath]) => folders.some((folder) => isInside(folder, filePath))))
  for (const folder of folders) watchFolder(folder)
  send('library-watch-status', { done: true, folders, reason: 'folders' })
  if (folders.length) return runScan('folders', true)
  known = new Map()
  return { ok: true, changed: 0 }
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {LibraryWatchOptions} p1
 */
function register(ipcMain, { getMainWindow: getWindow, isMainContentSender, getFolders }) {
  getMainWindow = typeof getWindow === 'function' ? getWindow : () => null
  /** @type {(event: import('electron').IpcMainEvent|import('electron').IpcMainInvokeEvent) => boolean} */
  const allowed = (event) => isMainContentSender(event)

  ipcMain.handle(
    'library-watch-choose',
    async (/** @type {import("electron").IpcMainInvokeEvent} */ event) => {
      if (!allowed(event)) return { ok: false }
      const parent = getMainWindow()
      /** @type {import('electron').OpenDialogOptions} */
      const openOptions = {
        title: '选择要监听的音乐文件夹',
        properties: ['openDirectory'],
      }
      const result = parent
        ? await dialog.showOpenDialog(parent, openOptions)
        : await dialog.showOpenDialog(openOptions)
      if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true }
      const folder = path.normalize(result.filePaths[0])
      const current = getFolders?.() || []
      if (current.some((item) => pathKey(item) === pathKey(folder)))
        return { ok: false, msg: '这个文件夹已在监听列表中' }
      // 目录选择器确认后才登记；设置层只接受这里登记的监听根。
      trustedPaths.approve(folder)
      return { ok: true, folder }
    },
  )

  ipcMain.handle('library-watch-retry', async (event, { force } = {}) => {
    if (!allowed(event)) return { ok: false }
    if (!folders.length) return { ok: true, changed: 0 }
    return runScan('manual', force !== false)
  })
}

module.exports = { register, applyFolders, isAudioName }
