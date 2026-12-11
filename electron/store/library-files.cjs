/* 本地曲库相关文件通道：资源管理器定位、歌词文件、音频文件/文件夹选择与扫描进度。扫描全部异步并设深度/文件数/时间上限，避免大曲库或目录联接把主进程拖死。 */
const { errorMessage } = require('../lib/errors.cjs')
const { dialog, shell } = require('electron')
const path = require('path')
const fsp = require('fs').promises
const { dataDir } = require('../data-path.cjs')
const { rememberLocalAudioPaths } = require('../net/protocols.cjs')
const { enrichAudioFiles, decodeChineseBuffer } = require('../audioMetadata.cjs')

// 文件选择器与文件夹扫描共用同一套扩展名，避免“手动能选、扫描看不到”。
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'flac', 'm4a', 'm4b', 'aac', 'ogg', 'wma', 'opus', 'aiff', 'aif']

/** @typedef {{ path: string, name: string }} AudioFileCandidate */
/** @typedef {{ count: number, total?: number, parsed?: number, parsing?: boolean, done: boolean }} ScanProgress */
/** @typedef {{ getMainWindow: () => import('electron').BrowserWindow|null, isMainContentSender: (event: import('electron').IpcMainEvent|import('electron').IpcMainInvokeEvent) => boolean, getDownloadDir?: () => string }} LibraryFilesDeps */

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {LibraryFilesDeps} deps
 */
function register(ipcMain, { getMainWindow, isMainContentSender, getDownloadDir }) {
  /** @type {(event: import('electron').IpcMainEvent|import('electron').IpcMainInvokeEvent) => boolean} */
  const allowed = (event) => isMainContentSender(event)
  const currentDownloadsDir = () => {
    const configured = typeof getDownloadDir === 'function' ? getDownloadDir() : ''
    return path.resolve(configured || path.join(dataDir(), 'downloads'))
  }
  /** @param {import('electron').OpenDialogOptions} options */
  const showOpenDialog = (options) => {
    const win = getMainWindow()
    return win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options)
  }
  // 在系统文件管理器中显示已下载/本地文件。
  // 只允许当前下载目录内的真实普通文件，避免把资源管理器当任意路径探测器
  // realpath 同时挡住“目录内符号链接指向目录外”的逃逸。
  ipcMain.handle(
    'reveal-in-folder',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: { filePath?: unknown }) => Promise<{ ok: boolean }>} */
    async (event, { filePath } = {}) => {
      if (!allowed(event)) return { ok: false }
      if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return { ok: false }
      let real
      try {
        real = await fsp.realpath(filePath)
      } catch {
        return { ok: false }
      }
      const downloads = currentDownloadsDir()
      const root = process.platform === 'win32' ? downloads.toLowerCase() : downloads
      const parent = process.platform === 'win32' ? path.dirname(real).toLowerCase() : path.dirname(real)
      if (parent !== root) return { ok: false }
      try {
        const st = await fsp.stat(real)
        if (!st.isFile()) return { ok: false }
      } catch {
        return { ok: false }
      }
      try {
        shell.showItemInFolder(real)
        return { ok: true }
      } catch {
        return { ok: false }
      }
    },
  )

  // 选择并读取本地 .lrc / .txt 歌词文件（utf8，容错 BOM）
  ipcMain.handle(
    'open-lyric-file',
    /** @type {(event: import('electron').IpcMainInvokeEvent) => Promise<{ ok: boolean, msg?: string, canceled?: boolean, content?: string, name?: string }>} */
    async (event) => {
      if (!allowed(event)) return { ok: false, msg: '拒绝未授权的文件选择' }
      const result = await showOpenDialog({
        title: '选择本地歌词文件',
        properties: ['openFile'],
        filters: [{ name: '歌词文件', extensions: ['lrc', 'txt'] }],
      })
      if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true }
      const file = result.filePaths[0]
      try {
        const st = await fsp.stat(file)
        if (!st.isFile() || st.size > 2 * 1024 * 1024) return { ok: false, msg: '歌词文件过大（上限 2MB）' }
        const buf = await fsp.readFile(file)
        // LRC 不一定是 UTF-8；沿用音频标签的 UTF-8/GB18030 探测，避免 GBK 歌词乱码。
        let raw = decodeChineseBuffer(buf)
        if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1) // 去 BOM
        return { ok: true, content: raw, name: path.basename(file) }
      } catch (err) {
        return { ok: false, msg: errorMessage(err) || '读取歌词失败' }
      }
    },
  )

  // 选择本地音频文件
  ipcMain.handle('open-audio-files', async (/** @type {import("electron").IpcMainInvokeEvent} */ event) => {
    if (!allowed(event)) return []
    const result = await showOpenDialog({
      title: '选择音乐文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '音频文件',
          extensions: AUDIO_EXTENSIONS,
        },
      ],
    })
    if (result.canceled) return []
    const files = result.filePaths.map((filePath) => ({
      path: filePath,
      name: path.basename(filePath),
    }))
    if (!files.length) return []
    // 本地音频协议只放行用户本次选中的文件。
    rememberLocalAudioPaths(files.map((f) => f.path))
    /** @type {(info: ScanProgress) => void} */
    const report = (info) => {
      const win = getMainWindow()
      if (!win || win.isDestroyed()) return
      win.webContents.send('audio-scan-progress', info)
    }
    report({ count: 0, total: files.length, parsed: 0, parsing: true, done: false })
    const enriched = await enrichAudioFiles(files, ({ parsed, total }) => {
      report({ count: total, total, parsed, parsing: true, done: false })
    })
    report({ count: enriched.length, done: true })
    return enriched
  })

  // 从资源管理器直接把文件拖进窗口：渲染层拿不到真实路径（Electron 32 起 File.path 已移除），
  // 由 preload 用 webUtils 取路径后发到这里解析标签。只接受普通文件 + 音频扩展名，
  // 并且和"选择文件"共用同一次路径放行，否则本地协议播放不了拖进来的曲子。
  ipcMain.handle(
    'parse-audio-paths',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: { paths?: unknown }) => Promise<AudioFileCandidate[]>} */
    async (event, { paths } = {}) => {
      if (!allowed(event)) return []
      const list = Array.isArray(paths) ? paths : []
      const exts = new Set(AUDIO_EXTENSIONS.map((e) => '.' + e))
      /** @type {AudioFileCandidate[]} */
      const files = []
      for (const raw of list.slice(0, 500)) {
        if (typeof raw !== 'string' || !path.isAbsolute(raw)) continue
        if (!exts.has(path.extname(raw).toLowerCase())) continue
        try {
          const st = await fsp.stat(raw)
          if (st.isFile()) files.push({ path: raw, name: path.basename(raw) })
        } catch {
          /* 拖进来的路径可能已被移动/删除，跳过即可 */
        }
      }
      if (!files.length) return []
      rememberLocalAudioPaths(files.map((f) => f.path))
      /** @type {(info: ScanProgress) => void} */
      const report = (info) => {
        const win = getMainWindow()
        if (!win || win.isDestroyed()) return
        win.webContents.send('audio-scan-progress', info)
      }
      report({ count: 0, total: files.length, parsed: 0, parsing: true, done: false })
      const enriched = await enrichAudioFiles(files, ({ parsed, total }) => {
        report({ count: total, total, parsed, parsing: true, done: false })
      })
      report({ count: enriched.length, done: true })
      return enriched
    },
  )

  // 选择文件夹并递归读取音频文件
  ipcMain.handle('open-audio-folder', async (/** @type {import("electron").IpcMainInvokeEvent} */ event) => {
    if (!allowed(event)) return []
    const result = await showOpenDialog({
      title: '选择音乐文件夹',
      properties: ['openDirectory'],
    })
    if (result.canceled) return []
    const exts = new Set(AUDIO_EXTENSIONS.map((e) => '.' + e))
    // 异步递归 + 深度上限 + realpath 去重防目录联接成环，避免大曲库同步阻塞主进程
    /** @type {AudioFileCandidate[]} */
    const found = []
    const MAX_DEPTH = 12
    const MAX_FILES = 20000 // 大曲库/盘符根目录都能把遍历拖死，给硬上限
    const DEADLINE = Date.now() + 8000
    // 只有真的撞到上限才标 truncated；恰好扫到 20000 首且已遍历完不算截断。
    let truncated = false
    let truncatedReason = ''
    const visited = new Set()
    // 目录很深时用户只看到"卡住"：按 200ms 节流把进度推给渲染层，至少知道在动。
    let lastReport = 0
    /** @type {(info: ScanProgress) => void} */
    const report = (info) => {
      const win = getMainWindow()
      if (!win || win.isDestroyed()) return
      const now = Date.now()
      if (!info.done && now - lastReport < 200) return
      lastReport = now
      win.webContents.send('audio-scan-progress', info)
    }
    /** @type {(dir: string, depth: number) => Promise<void>} */
    const walk = async (dir, depth) => {
      if (depth > MAX_DEPTH) {
        truncated = true
        truncatedReason = 'depth'
        return
      }
      if (Date.now() > DEADLINE) {
        truncated = true
        truncatedReason = 'deadline'
        return
      }
      if (found.length >= MAX_FILES) {
        truncated = true
        truncatedReason = 'maxFiles'
        return
      }
      let real
      try {
        real = await fsp.realpath(dir)
      } catch {
        return
      }
      if (visited.has(real)) return
      visited.add(real)
      /** @type {import('fs').Dirent[]} */
      let entries = []
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (found.length >= MAX_FILES || Date.now() > DEADLINE) {
          truncated = true
          truncatedReason = found.length >= MAX_FILES ? 'maxFiles' : 'deadline'
          break
        }
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) await walk(full, depth + 1)
        else if (exts.has(path.extname(entry.name).toLowerCase())) {
          found.push({ path: full, name: entry.name })
          report({ count: found.length, done: false })
        }
      }
    }
    report({ count: 0, done: false })
    await walk(result.filePaths[0], 0)
    rememberLocalAudioPaths(found.map((f) => f.path))
    if (!found.length) {
      report({ count: 0, done: true })
      return { files: [], truncated, reason: truncatedReason }
    }
    // 元数据解析放在主进程：music-metadata 支持 ID3/FLAC/Vorbis 等标签，并补 GBK/GB18030 中文编码兜底；渲染层只负责把字段并进本地曲目。
    report({ count: found.length, total: found.length, parsed: 0, parsing: true, done: false })
    const files = await enrichAudioFiles(
      found,
      ({ parsed, total }) => {
        report({ count: total, total, parsed, parsing: true, done: false })
      },
      { maxMs: 30000 },
    )
    report({ count: files.length, done: true })
    return {
      files,
      truncated,
      reason: truncatedReason,
      metadataTruncated: !!files.metadataTruncated,
    }
  })
}

module.exports = { register }
