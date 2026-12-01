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

let folders = []
let watchers = new Map()
let known = new Map()
let scanTimer = null
let scanning = false
let rescanQueued = false
let getMainWindow = () => null

function send(channel, payload) {
  try {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) return
    win.webContents.send(channel, payload)
  } catch (_) {}
}

function isAudioName(name) {
  return AUDIO_EXTENSIONS.has(path.extname(String(name || '')).toLowerCase())
}

async function scanFolder(root) {
  const found = []
  const visited = new Set()
  const deadline = Date.now() + SCAN_BUDGET_MS
  const walk = async (dir, depth) => {
    if (depth > MAX_DEPTH || Date.now() > deadline || found.length >= MAX_FILES) return
    let real
    try {
      real = await fsp.realpath(dir)
    } catch (_) {
      return
    }
    if (visited.has(real)) return
    visited.add(real)
    let entries = []
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch (_) {
      return
    }
    for (const entry of entries) {
      if (Date.now() > deadline || found.length >= MAX_FILES) return
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
        continue
      }
      if (!entry.isFile() || !isAudioName(entry.name)) continue
      let stat
      try {
        stat = await fsp.stat(full)
      } catch (_) {
        continue
      }
      found.push({ path: full, name: entry.name, mtimeMs: stat.mtimeMs, size: stat.size })
    }
  }
  await walk(root, 0)
  return found
}

async function runScan(reason, force) {
  if (scanning) {
    rescanQueued = true
    return { ok: true, queued: true }
  }
  scanning = true
  try {
    const changed = []
    for (const root of folders) {
      const files = await scanFolder(root)
      for (const file of files) {
        const prev = known.get(file.path)
        if (force || !prev || prev.mtimeMs !== file.mtimeMs || prev.size !== file.size) {
          changed.push(file)
        }
        known.set(file.path, { mtimeMs: file.mtimeMs, size: file.size })
      }
    }
    if (!changed.length) {
      send('library-watch-status', { done: true, changed: 0, reason })
      return { ok: true, changed: 0 }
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
      ({ parsed, total }) => {
        send('library-watch-status', {
          done: false,
          parsing: true,
          parsed,
          total,
          changed: changed.length,
          reason,
        })
      },
      { maxMs: 30000 },
    )
    send('library-watch-files', { files, reason })
    send('library-watch-status', { done: true, changed: files.length, reason })
    return { ok: true, changed: files.length }
  } catch (err) {
    send('library-watch-status', { done: true, error: err?.message || String(err), reason })
    return { ok: false, msg: err?.message || String(err) }
  } finally {
    scanning = false
    if (rescanQueued) {
      rescanQueued = false
      scheduleScan('queued')
    }
  }
}

function scheduleScan(reason) {
  if (scanTimer) clearTimeout(scanTimer)
  scanTimer = setTimeout(() => {
    scanTimer = null
    runScan(reason, false)
  }, DEBOUNCE_MS)
}

function closeWatcher(folder) {
  const watcher = watchers.get(folder)
  if (!watcher) return
  try {
    watcher.close()
  } catch (_) {}
  watchers.delete(folder)
}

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
        error: `监听中断：${err?.message || String(err)}`,
        folder,
      })
    })
    watchers.set(folder, watcher)
  } catch (err) {
    send('library-watch-status', {
      done: true,
      error: `无法监听 ${folder}：${err?.message || String(err)}`,
      folder,
    })
  }
}

async function applyFolders(next) {
  const clean = []
  const seen = new Set()
  for (const raw of Array.isArray(next) ? next : []) {
    if (typeof raw !== 'string') continue
    const folder = path.normalize(raw.trim())
    if (!folder || !path.isAbsolute(folder)) continue
    const key = process.platform === 'win32' ? folder.toLowerCase() : folder
    if (seen.has(key)) continue
    seen.add(key)
    clean.push(folder)
  }
  for (const folder of [...watchers.keys()]) {
    if (!clean.includes(folder)) closeWatcher(folder)
  }
  folders = clean
  for (const folder of folders) watchFolder(folder)
  send('library-watch-status', { done: true, folders, reason: 'folders' })
  if (folders.length) return runScan('folders', true)
  known = new Map()
  return { ok: true, changed: 0 }
}

function register(ipcMain, { getMainWindow: getWindow, isMainContentSender, getFolders }) {
  getMainWindow = typeof getWindow === 'function' ? getWindow : () => null
  const allowed = (event) => isMainContentSender(event)

  ipcMain.handle('library-watch-choose', async (event) => {
    if (!allowed(event)) return { ok: false }
    const result = await dialog.showOpenDialog(getMainWindow(), {
      title: '选择要监听的音乐文件夹',
      properties: ['openDirectory'],
    })
    if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true }
    const folder = path.normalize(result.filePaths[0])
    const current = getFolders?.() || []
    if (current.some((item) => item === folder)) return { ok: false, msg: '这个文件夹已在监听列表中' }
    // 目录选择器确认后才登记；设置层只接受这里登记的监听根。
    trustedPaths.approve(folder)
    return { ok: true, folder }
  })

  ipcMain.handle('library-watch-retry', async (event, { force } = {}) => {
    if (!allowed(event)) return { ok: false }
    if (!folders.length) return { ok: true, changed: 0 }
    return runScan('manual', force !== false)
  })

  ipcMain.handle('library-watch-list', async (event) => {
    if (!allowed(event)) return { ok: false }
    return { ok: true, folders: [...folders] }
  })
}

module.exports = { register, applyFolders, isAudioName }
