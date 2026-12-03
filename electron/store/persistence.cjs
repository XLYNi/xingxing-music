/*
 * 续播 / 本地曲库 / 自建歌单持久化。用磁盘 JSON 而非 localStorage：加密/无痕场景下 localStorage 可能不可用，且文件便于跨实例读取。所有写入走原子写；所有上限按 UTF-8
 * 字节而不是 JS 字符串长度计算。
 */
const fsp = require('fs').promises
const path = require('path')
const { dataFile } = require('../data-path.cjs')
const { writeFileAtomic, writeFileAtomicAsync } = require('../lib/atomic-write.cjs')

const PLAYBACK_STATE_FILE = dataFile('xx-playback-state.json')
const LOCAL_LIBRARY_FILE = dataFile('xx-local-library.json')
const PLAYLISTS_FILE = dataFile('xx-playlists.json')
const MB = 1024 * 1024
/** @typedef {{ id: string, name: string, createdAt: number, tracks: Record<string, unknown>[] }} Playlist

/** @param {unknown} value @returns {Record<string, unknown>} */
function asRecord(value) {
  return value && typeof value === 'object' ? /** @type {Record<string, unknown>} */ (value) : {}
}

/** @param {unknown} err @returns {boolean} */
function isEnoent(err) {
  return err instanceof Error && /** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT'
}

/** @param {unknown} err @returns {string} */
function errorMessage(err) {
  return err instanceof Error ? err.message : String(err)
}

/** @param {string} text */
const byteLength = (text) => Buffer.byteLength(text, 'utf8')

/** @type {Record<string, unknown> | null} */
let lastPlaybackState = null
let lastPlaybackText = ''
let lastPlaybackPersistedText = ''
let playbackVersion = 0
/** @type {Promise<unknown>} */
let playbackWriteChain = Promise.resolve()
let lastLocalLibraryText = ''
let lastLocalLibraryPersistedText = ''
/** @type {Promise<unknown>} */
let localLibraryWriteChain = Promise.resolve()
/** @type {Playlist[] | null} */
let lastPlaylistsData = null
let lastPlaylistsText = ''
let lastPlaylistsPersistedText = ''
let playlistsVersion = 0
/** @type {Promise<unknown>} */
let playlistsWriteChain = Promise.resolve()

function writeLocalLibraryAsync(/** @type {string} */ text) {
  const run = localLibraryWriteChain.then(async () => {
    const ok = await writeFileAtomicAsync(LOCAL_LIBRARY_FILE, text)
    if (ok) lastLocalLibraryPersistedText = text
    return ok
  })
  localLibraryWriteChain = run.catch(() => false)
  return run
}

async function flushLocalLibrary() {
  if (!lastLocalLibraryText || lastLocalLibraryText === lastLocalLibraryPersistedText) {
    await localLibraryWriteChain
    return { ok: true }
  }
  const ok = await writeLocalLibraryAsync(lastLocalLibraryText)
  await localLibraryWriteChain
  return { ok }
}

function writePlaylistsAsync(/** @type {Playlist[]} */ clean, /** @type {string} */ text) {
  const version = ++playlistsVersion
  lastPlaylistsData = clean
  lastPlaylistsText = text
  const run = playlistsWriteChain.then(async () => {
    const ok = await writeFileAtomicAsync(PLAYLISTS_FILE, text, {
      // 旧快照写完后如果已经有更新版本（尤其是 beforeunload 的同步保存），rename 前放弃，避免慢异步把新歌单覆盖回旧内容。
      canCommit: () => version === playlistsVersion,
    })
    if (ok && version === playlistsVersion) lastPlaylistsPersistedText = text
    return ok
  })
  playlistsWriteChain = run.catch(() => false)
  return run
}

async function flushPlaylists() {
  if (!lastPlaylistsData || lastPlaylistsText === lastPlaylistsPersistedText) {
    await playlistsWriteChain
    return { ok: true }
  }
  const ok = await writePlaylistsAsync(lastPlaylistsData, lastPlaylistsText)
  await playlistsWriteChain
  return { ok }
}

function rememberPlaybackState(/** @type {Record<string, unknown>} */ state, /** @type {string} */ text) {
  const version = ++playbackVersion
  lastPlaybackState = state
  lastPlaybackText = text
  return version
}

function writePlaybackStateAsync(/** @type {Record<string, unknown>} */ state, /** @type {string} */ text) {
  const version = rememberPlaybackState(state, text)
  const run = playbackWriteChain.then(async () => {
    const ok = await writeFileAtomicAsync(PLAYBACK_STATE_FILE, text, {
      // beforeunload 的同步通道只更新内存与版本；旧异步快照 rename 前必须让位。
      canCommit: () => version === playbackVersion,
    })
    if (ok && version === playbackVersion) lastPlaybackPersistedText = text
    return ok
  })
  playbackWriteChain = run.catch(() => false)
  return run
}

async function flushPlaybackState() {
  if (!lastPlaybackState || !lastPlaybackText || lastPlaybackText === lastPlaybackPersistedText) {
    await playbackWriteChain
    return { ok: true }
  }
  const ok = await writePlaybackStateAsync(lastPlaybackState, lastPlaybackText)
  await playbackWriteChain
  return { ok }
}

function validateLocalLibrary(/** @type {unknown} */ data) {
  const list = /** @type {unknown[]} */ (data)
  if (!Array.isArray(data)) throw new Error('本地曲库数据格式错误')
  if (list.length > 20000) throw new Error('本地曲库条目超过上限（20000）')
  for (const raw of list) {
    const t = asRecord(raw)
    if (raw === null || typeof raw !== 'object') throw new Error('本地曲库含无效条目')
    if (
      t.source !== 'local' ||
      typeof t.key !== 'string' ||
      !t.key ||
      typeof t.path !== 'string' ||
      !t.path
    ) {
      throw new Error('本地曲库条目缺少 source/key/path')
    }
    // 持久化的本地曲库只接受 Windows 绝对盘符路径；相对路径/UNC/超长路径
    // 既不能被 local-audio 协议命中，也会在扫描/恢复时变成不可预期的目标。
    if (!/^[a-zA-Z]:[\\/]/.test(String(t.path)) || String(t.path).length > 32767) {
      throw new Error('本地曲库 path 必须是绝对盘符路径：' + String(t.path).slice(0, 80))
    }
  }
  return list
}

function validatePlaylists(/** @type {unknown} */ data) {
  const list = /** @type {unknown[]} */ (data)
  if (!Array.isArray(data)) throw new Error('歌单数据格式错误')
  if (list.length > 500) throw new Error('歌单数量超过上限（500）')
  const ids = new Set()
  let totalTracks = 0
  /** @type {Playlist[]} */
  const clean = []
  for (const raw of list) {
    const p = asRecord(raw)
    if (
      raw === null ||
      typeof raw !== 'object' ||
      typeof p !== 'object' ||
      typeof p.id !== 'string' ||
      !p.id ||
      typeof p.name !== 'string' ||
      !p.name.trim()
    ) {
      throw new Error('歌单条目缺少 id/name')
    }
    // 先规范化再查重；否则两个超长且前缀相同的 id 落盘后会被截成同一个。
    const id = String(p.id).slice(0, 128)
    if (ids.has(id)) throw new Error('歌单 id 重复：' + id)
    ids.add(id)
    if (!Array.isArray(p.tracks)) throw new Error('歌单 tracks 不是数组：' + String(p.name))
    /** @type {Record<string, unknown>[]} */
    const tracks = []
    for (const rawTrack of p.tracks) {
      const t = asRecord(rawTrack)
      if (
        rawTrack === null ||
        typeof rawTrack !== 'object' ||
        typeof t.key !== 'string' ||
        !t.key ||
        typeof t.title !== 'string'
      ) {
        throw new Error('歌单曲目缺少 key/title：' + String(p.name))
      }
      tracks.push(t)
    }
    totalTracks += tracks.length
    if (totalTracks > 20000) throw new Error('歌单曲目总量超过上限（20000）')
    clean.push({
      id,
      name: String(p.name).slice(0, 200),
      createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
      tracks,
    })
  }
  return clean
}

async function persistPlaylists(/** @type {unknown} */ data) {
  // 主进程不能相信渲染层：形状不对直接拒绝，不再默默过滤掉坏条目。
  try {
    const clean = validatePlaylists(data)
    const text = JSON.stringify(clean)
    if (byteLength(text) > 20 * MB) return { ok: false, msg: '歌单数据超过 20MB 上限' }
    // 和本地曲库一样走异步原子写；beforeunload 的同步保存会递增版本，让尚未 rename 的旧异步快照主动放弃。
    const ok = await writePlaylistsAsync(clean, text)
    return ok ? { ok: true, data: clean } : { ok: false, msg: '歌单写入失败' }
  } catch (/** @type {any} */ e) {
    return { ok: false, msg: '歌单校验/写入失败：' + errorMessage(e) }
  }
}

function persistPlaylistsNow(/** @type {unknown} */ data) {
  try {
    const clean = validatePlaylists(data)
    const text = JSON.stringify(clean)
    if (byteLength(text) > 20 * MB) return { ok: false, msg: '歌单数据超过 20MB 上限' }
    lastPlaylistsData = clean
    lastPlaylistsText = text
    playlistsVersion += 1
    const ok = writeFileAtomic(PLAYLISTS_FILE, text)
    if (ok) lastPlaylistsPersistedText = text
    return ok ? { ok: true, data: clean } : { ok: false, msg: '歌单写入失败' }
  } catch (/** @type {any} */ e) {
    return { ok: false, msg: '歌单校验/写入失败：' + errorMessage(e) }
  }
}

// 损坏备份只用于抢救，不能无限增长；启动时清理 30 天前的 .corrupt-*。
async function cleanupCorruptBackups() {
  const dir = path.dirname(PLAYLISTS_FILE)
  /** @type {string[]} */
  let names = []
  try {
    names = await fsp.readdir(dir)
  } catch {
    return
  }
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
  await Promise.all(
    names
      .filter((name) => name.includes('.corrupt-'))
      .map(async (name) => {
        const full = path.join(dir, name)
        try {
          const st = await fsp.stat(full)
          if (st.isFile() && st.mtimeMs < cutoff) await fsp.unlink(full)
        } catch {}
      }),
  )
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ isMainContentSender: (event: import('electron').IpcMainEvent | import('electron').IpcMainInvokeEvent) => boolean }} options
 */
function register(ipcMain, { isMainContentSender }) {
  cleanupCorruptBackups().catch(() => {})
  // 持久化通道统一校验发送者。主窗口的 WebContents 相等比较不可伪造，且 window/main-window 的 isMainContentSender 还会拒绝子 frame 与第三方页面。
  const deny = () => ({ ok: false, msg: '拒绝未授权的持久化调用' })
  /** @param {import('electron').IpcMainInvokeEvent} event */
  const allowed = (event) => isMainContentSender(event)

  ipcMain.handle('playback-state-load', async (event) => {
    if (!allowed(event)) return null
    try {
      const st = await fsp.stat(PLAYBACK_STATE_FILE)
      if (!st.isFile() || st.size > 8 * MB) return null
      const raw = await fsp.readFile(PLAYBACK_STATE_FILE, 'utf8')
      const data = JSON.parse(raw)
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null
      // 实际快照字段是 playlist，不是 queue；损坏的 playlist 必须在入口拒绝，否则恢复层会把一列坏数据当成“没有队列”静默丢掉。
      if (data.playlist != null && !Array.isArray(data.playlist)) return null
      if (data.queue != null && !Array.isArray(data.queue)) return null
      if (data.currentIndex != null && (!Number.isInteger(data.currentIndex) || data.currentIndex < -1))
        return null
      if (
        data.currentTime != null &&
        (!Number.isFinite(Number(data.currentTime)) || Number(data.currentTime) < 0)
      )
        return null
      return data
    } catch {
      return null
    }
  })
  ipcMain.handle('playback-state-save', async (event, /** @type {{ state?: unknown }} */ { state } = {}) => {
    if (!allowed(event)) return deny()
    if (!state || typeof state !== 'object' || Array.isArray(state))
      return { ok: false, msg: '播放状态格式错误' }
    let text
    try {
      text = JSON.stringify(state)
    } catch {
      return { ok: false, msg: '播放状态无法序列化' }
    }
    if (byteLength(text) > 8 * MB) return { ok: false, msg: '播放状态超过 8MB 上限' }
    // 不再用 800ms 延迟写后立即 resolve：渲染层必须等到真正 fsync+rename 的结果，否则磁盘满/权限失败时会显示“已保存”。
    // 8MB 快照改异步原子写，避免每 15s/调音量时同步写阻塞主进程
    // 版本号保证 beforeunload 的同步兜底不会被旧异步快照覆盖。
    const ok = await writePlaybackStateAsync(/** @type {Record<string, unknown>} */ (state), text)
    return ok ? { ok: true } : { ok: false, msg: '播放状态写入失败' }
  })
  // beforeunload 的同步兜底：只写最后一份快照，避免退出瞬间异步 invoke 来不及。
  ipcMain.on('playback-state-save-now', (event, payload) => {
    if (!isMainContentSender(event)) {
      event.returnValue = { ok: false }
      return
    }
    const state = payload && typeof payload === 'object' ? payload.state : null
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      event.returnValue = { ok: false }
      return
    }
    // 同步通道没有 invoke 的天然背压，先按 UTF-8 字节限制快照体积
    // 超限只拒绝本次写入，不能让渲染层用超大 payload 卡死主进程事件循环。
    let text
    try {
      text = JSON.stringify(state)
      if (byteLength(text) > 4 * MB) {
        event.returnValue = { ok: false, msg: '播放状态过大，已跳过本次快照' }
        return
      }
    } catch {
      event.returnValue = { ok: false, msg: '播放状态无法序列化' }
      return
    }
    // 同步通道只把 state 收进内存并立即放行，真正的磁盘写入延后到事件循环
    // 关窗时由 before-quit 的 flushPlaybackState 兜底，避免 sendSync 被同步 IO 卡死。
    // 版本号递增，让尚未 rename 的旧异步快照主动放弃。
    // 显式标记 persisted:false，调用方不能把这次返回值当成“已经落盘”。
    rememberPlaybackState(state, text)
    setTimeout(() => {
      flushPlaybackState().catch(() => {})
    }, 50)
    event.returnValue = { ok: true, deferred: true, persisted: false }
  })

  ipcMain.handle('local-library-load', async (event) => {
    if (!allowed(event)) return { ok: false, data: null, msg: '拒绝未授权的持久化调用' }
    try {
      const st = await fsp.stat(LOCAL_LIBRARY_FILE)
      if (!st.isFile() || st.size > 20 * MB)
        return { ok: false, data: null, msg: '本地曲库文件过大或不是普通文件' }
      const raw = await fsp.readFile(LOCAL_LIBRARY_FILE, 'utf8')
      return { ok: true, data: validateLocalLibrary(JSON.parse(raw)) }
    } catch (/** @type {any} */ e) {
      if (isEnoent(e)) return { ok: true, data: null }
      try {
        await fsp.copyFile(LOCAL_LIBRARY_FILE, LOCAL_LIBRARY_FILE + '.corrupt-' + Date.now())
      } catch {}
      return { ok: false, data: null, msg: '本地曲库损坏或格式非法，已备份原文件：' + errorMessage(e) }
    }
  })
  ipcMain.handle('local-library-save', async (event, /** @type {{ data?: unknown }} */ { data } = {}) => {
    if (!allowed(event)) return deny()
    try {
      const clean = validateLocalLibrary(data)
      const text = JSON.stringify(clean)
      if (byteLength(text) > 20 * MB) return { ok: false, msg: '本地曲库超过 20MB 上限' }
      // 本地曲库最大可到 20MB，普通保存改用异步原子写，避免同步写阻塞主进程。
      // 同一文件的多次保存用链式队列串行，关闭前 flushLocalLibrary 再补写最后一份。
      lastLocalLibraryText = text
      const ok = await writeLocalLibraryAsync(text)
      return ok ? { ok: true } : { ok: false, msg: '本地曲库写入失败' }
    } catch (/** @type {any} */ e) {
      return { ok: false, msg: '本地曲库校验/写入失败：' + errorMessage(e) }
    }
  })

  ipcMain.handle('playlists-load', async (event) => {
    if (!allowed(event)) return { ok: false, data: [], msg: '拒绝未授权的持久化调用' }
    let raw
    try {
      const st = await fsp.stat(PLAYLISTS_FILE)
      if (!st.isFile() || st.size > 20 * MB) {
        return { ok: false, data: [], msg: '歌单文件过大或不是普通文件' }
      }
      raw = await fsp.readFile(PLAYLISTS_FILE, 'utf8')
    } catch (/** @type {any} */ e) {
      if (isEnoent(e)) return { ok: true, data: [] }
      return { ok: false, data: [], msg: '歌单文件读取失败：' + errorMessage(e) }
    }
    try {
      const data = JSON.parse(raw)
      return { ok: true, data: validatePlaylists(data) }
    } catch (/** @type {any} */ e) {
      // 解析/校验失败绝不能当成"空歌单"静默继续：先留一份损坏原件，再向渲染层报错，渲染层据此不覆盖磁盘，用户仍可从备份里抢救。
      try {
        await fsp.copyFile(PLAYLISTS_FILE, PLAYLISTS_FILE + '.corrupt-' + Date.now())
      } catch {}
      return { ok: false, data: [], msg: '歌单文件损坏或格式非法，已备份原文件：' + errorMessage(e) }
    }
  })
  ipcMain.handle('playlists-save', async (event, /** @type {{ data?: unknown }} */ { data } = {}) => {
    if (!allowed(event)) return deny()
    return persistPlaylists(data)
  })
  // 退出前兜底改为异步 invoke，不再 sendSync 阻塞渲染线程。
  ipcMain.handle('playlists-save-now', async (event, /** @type {{ data?: unknown }} */ { data } = {}) => {
    if (!allowed(event)) return deny()
    return persistPlaylists(data)
  })
  // 保留旧的同步通道给旧版渲染层（升级期间页面可能还在跑旧 preload）。
  ipcMain.on('playlists-save-now-sync', (event, payload) => {
    if (!isMainContentSender(event)) {
      event.returnValue = { ok: false }
      return
    }
    event.returnValue = persistPlaylistsNow(payload && typeof payload === 'object' ? payload.data : null)
  })
}

module.exports = {
  register,
  flushPlaybackState,
  flushLocalLibrary,
  flushPlaylists,
  validateLocalLibrary,
  validatePlaylists,
}
