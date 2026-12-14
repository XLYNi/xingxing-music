/*
 * 在线音乐缓存：播过的完整在线曲目在后台落一份本地文件，下次优先本地播放。
 *
 * 设计边界：
 * - 只缓存完整音频；试听片段、本地文件和下载文件不进入这里。
 * - 缓存目录默认 userData/cache/audio；用户可在设置里改到其他目录，主进程用
 *   settings.cache.dir + trustedPaths 校验后才接受，渲染层不能直接传任意路径。
 * - 索引与清理逻辑全部在主进程；渲染层只拿聚合统计和 local-audio URL。
 * - 缓存文件同样经过 local-audio 白名单，不能凭任意路径读取。
 */
const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const { errorMessage } = require('../lib/errors.cjs')
const { dataDir } = require('../data-path.cjs')
const { downloadTo: defaultDownloadTo } = require('../net/downloader.cjs')
const { asRecord } = require('../lib/as-record.cjs')
const {
  CACHE_DEFAULT_LIMIT_GB,
  CACHE_DIR_NAME,
  CACHE_LIMIT_GB,
  INDEX_NAME,
  cacheKey,
  cacheKeyPrefix,
  cleanText,
  hashKey,
  localAudioUrl,
  normalizeQuality,
  normalizeSource,
  pickExt,
  trackIdentity,
  validCacheFileName,
  validHttpUrl,
} = require('./audio-cache-utils.cjs')
const { registerAudioCacheIpc } = require('./audio-cache-ipc.cjs')
const { flushCache, listCache, removeCached, waitCacheIdle } = require('./audio-cache-query.cjs')
const {
  applyPrefs,
  emitChanged,
  evict,
  loadIndex,
  migrateLegacyDir,
  persistIndex,
  readPrefs,
  removeEntry,
  scheduleIndexWrite,
} = require('./audio-cache-index.cjs')
/**
 * @typedef {import('./audio-cache-utils.cjs').CacheEntry} CacheEntry
 * @typedef {import('./audio-cache-utils.cjs').CacheJob} CacheJob
 * @typedef {import('./audio-cache-index.cjs').CacheState} CacheState
 * @typedef {{ enabled: boolean, limitBytes: number }} CachePrefs
 * @typedef {{ dir?: string, migrateFrom?: string, getSettings?: () => { cache?: { enabled?: boolean, limitGb?: number } }, downloadTo?: typeof defaultDownloadTo, onCached?: (file: string) => void, onChanged?: () => void, maxBytes?: number }} AudioCacheOptions
 */
/**
 * @param {AudioCacheOptions} [options]
 */
function createAudioCache({
  dir,
  migrateFrom,
  getSettings,
  downloadTo = defaultDownloadTo,
  onCached,
  onChanged,
  maxBytes,
} = {}) {
  const fixedLimitBytes =
    typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 0
  /** @type {CacheState} */
  const state = {
    cacheDir: path.resolve(dir || path.join(dataDir(), CACHE_DIR_NAME)),
    indexFile: '',
    entries: new Map(),
    totalBytes: 0,
    enabled: true,
    limitBytes: fixedLimitBytes || CACHE_DEFAULT_LIMIT_GB * 1024 * 1024 * 1024,
    generation: 0,
    activeJob: null,
    indexTimer: null,
    indexWriteChain: Promise.resolve(),
    initialized: null,
    pending: new Map(),
    // 自定义目录首次启动时，把旧默认目录里的索引与音频搬过来；搬完再读索引。
    migrateSource: migrateFrom ? path.resolve(migrateFrom) : '',
    fixedLimitBytes,
    getSettings,
    onCached,
    onChanged,
  }
  state.indexFile = path.join(state.cacheDir, INDEX_NAME)
  /** @param {CachePrefs} prefs */
  function applyPreferences(prefs) {
    return applyPrefs(state, prefs)
  }
  /**
   * @param {string} nextDir
   * @param {{ migrateFrom?: string }} [options]
   */
  function setDir(nextDir, { migrateFrom: nextMigrateFrom } = {}) {
    if (state.initialized) throw new Error('缓存已初始化，不能切换目录')
    state.cacheDir = path.resolve(nextDir || path.join(dataDir(), CACHE_DIR_NAME))
    state.indexFile = path.join(state.cacheDir, INDEX_NAME)
    state.migrateSource = nextMigrateFrom ? path.resolve(nextMigrateFrom) : ''
  }
  function init() {
    if (!state.initialized) {
      state.initialized = (async () => {
        try {
          await migrateLegacyDir(state)
          await loadIndex(state)
        } catch (err) {
          // 一次失败不能让 Promise 永久处于 rejected：清空后下次调用可重试。
          state.initialized = null
          console.error('[星星Music] 音乐缓存初始化失败:', errorMessage(err))
          throw err
        }
      })()
      // 防止没有调用方 await 时产生 unhandled rejection；真实调用仍会收到拒绝。
      state.initialized.catch(() => {})
    }
    return state.initialized
  }
  /**
   * 命中索引后校验磁盘文件，返回可用尺寸；文件缺失/为空按未命中处理。
   * @param {CacheEntry} entry
   * @returns {Promise<number | null>}
   */
  async function statEntry(entry) {
    try {
      const stat = await fsp.stat(path.join(state.cacheDir, entry.file))
      return stat.isFile() && stat.size > 0 ? stat.size : null
    } catch {
      return null
    }
  }
  /** @param {unknown} track @param {unknown} quality */
  async function getCached(track, quality) {
    await init()
    const prefs = readPrefs(state)
    applyPreferences(prefs)
    if (!prefs.enabled) return null
    const key = cacheKey(track, quality)
    if (!key) return null
    const entry = state.entries.get(key)
    if (!entry) return null
    const size = await statEntry(entry)
    if (size == null) {
      await removeEntry(state, key)
      scheduleIndexWrite(state)
      emitChanged(state)
      return null
    }
    const full = path.join(state.cacheDir, entry.file)
    entry.atime = Date.now()
    entry.size = size
    state.totalBytes = [...state.entries.values()].reduce((sum, item) => sum + item.size, 0)
    scheduleIndexWrite(state)
    return {
      path: full,
      size: entry.size,
      quality: typeof quality === 'string' ? quality : entry.quality,
      url: localAudioUrl(full),
    }
  }
  /** @param {unknown} track @param {unknown} quality @param {unknown} url */
  async function put(track, quality, url) {
    await init()
    const prefs = readPrefs(state)
    applyPreferences(prefs)
    if (!prefs.enabled) return { ok: false, disabled: true }
    const key = cacheKey(track, quality)
    if (!key) return { ok: false, msg: '曲目信息不足，无法缓存' }
    if (!validHttpUrl(url)) return { ok: false, msg: '缓存地址无效' }
    if (state.entries.has(key)) {
      const entry = /** @type {CacheEntry} */ (state.entries.get(key))
      const size = await statEntry(entry)
      if (size != null) {
        entry.atime = Date.now()
        entry.size = size
        scheduleIndexWrite(state)
        return { ok: true, cached: true, size }
      }
      await removeEntry(state, key)
      scheduleIndexWrite(state)
    }
    if (state.pending.has(key)) return { ok: true, queued: true }
    /** @type {CacheJob} */
    const job = {
      key,
      track: asRecord(track),
      quality: normalizeQuality(normalizeSource(asRecord(track).source), quality),
      url: String(url),
      controller: new AbortController(),
      generation: state.generation,
      done: null,
      progress: { received: 0, total: 0 },
    }
    state.pending.set(key, job)
    pump()
    return { ok: true, queued: true }
  }
  function pump() {
    if (state.activeJob || !state.pending.size) return
    const prefs = readPrefs(state)
    applyPreferences(prefs)
    if (!prefs.enabled) {
      state.pending.clear()
      return
    }
    const job = state.pending.values().next().value
    if (!job) return
    state.pending.delete(job.key)
    state.activeJob = job
    job.done = (async () => {
      const base = hashKey(job.key)
      const tmp = path.join(
        state.cacheDir,
        `${base}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.part`,
      )
      try {
        const info = await downloadTo(
          job.url,
          tmp,
          0,
          (/** @type {{ received?: unknown, total?: unknown }} */ p) => {
            job.progress = {
              received: Math.max(0, Number(p?.received) || 0),
              total: Math.max(0, Number(p?.total) || 0),
            }
          },
          job.controller.signal,
        )
        if (job.generation !== state.generation || !readPrefs(state).enabled) return
        const ext = pickExt(info?.finalUrl || job.url, info?.contentType)
        const dest = path.join(state.cacheDir, base + ext)
        let stat = null
        try {
          stat = await fsp.stat(dest)
        } catch {}
        if (stat?.isFile()) {
          try {
            await fsp.unlink(dest)
          } catch {}
        }
        await fsp.rename(tmp, dest)
        const finalStat = await fsp.stat(dest)
        if (!finalStat.isFile() || finalStat.size <= 0 || finalStat.size > state.limitBytes) {
          await fsp.unlink(dest).catch(() => {})
          return
        }
        const entry = {
          file: path.basename(dest),
          size: finalStat.size,
          atime: Date.now(),
          quality: job.quality,
          source: normalizeSource(job.track?.source),
          title: cleanText(job.track?.title, 200),
          artist: cleanText(job.track?.artist, 200),
          album: cleanText(job.track?.album, 200),
          platform: cleanText(job.track?.platform, 32),
          cachedAt: Date.now(),
        }
        state.entries.set(job.key, entry)
        state.totalBytes += entry.size
        try {
          onCached?.(dest)
        } catch {}
        await evict(state)
        await persistIndex(state)
        emitChanged(state)
      } catch {
        // 缓存是旁路能力：网络失败、取消、磁盘不足都只放弃这一首，不影响播放。
      } finally {
        try {
          await fsp.unlink(tmp)
        } catch {}
        if (state.activeJob === job) state.activeJob = null
        pump()
      }
    })()
    job.done.catch(() => {})
  }
  /** @param {unknown} track @param {unknown} quality */
  async function invalidate(track, quality) {
    await init()
    const exact = quality ? cacheKey(track, quality) : ''
    const prefix = cacheKeyPrefix(track)
    if (!exact && !prefix) return { ok: false }
    let removed = 0
    for (const key of [...state.entries.keys()]) {
      if (exact ? key === exact : key.startsWith(prefix)) {
        if (await removeEntry(state, key)) removed += 1
      }
    }
    if (removed) {
      await persistIndex(state)
      emitChanged(state)
    }
    return { ok: true, removed }
  }

  async function clear() {
    await init()
    state.generation += 1
    for (const job of state.pending.values()) {
      try {
        job.controller.abort()
      } catch {}
    }
    state.pending.clear()
    if (state.activeJob) {
      try {
        state.activeJob.controller.abort()
      } catch {}
      try {
        await state.activeJob.done
      } catch {}
    }
    let removed = 0
    let bytes = 0
    for (const key of [...state.entries.keys()]) {
      const entry = state.entries.get(key)
      bytes += entry?.size || 0
      if (await removeEntry(state, key)) removed += 1
    }
    try {
      const names = await fsp.readdir(state.cacheDir)
      await Promise.all(
        names
          .filter((name) => name.endsWith('.part'))
          .map((name) => fsp.unlink(path.join(state.cacheDir, name)).catch(() => {})),
      )
    } catch {}
    await persistIndex(state)
    emitChanged(state)
    return { ok: true, removed, bytes }
  }

  // 设置页缓存列表：按最近使用排序，只暴露可读元数据，不把内部文件路径交给渲染层。
  /** @param {{ limit?: number }} [options] */
  async function list(options = {}) {
    return listCache(state, init, options)
  }

  /** @param {string} key */
  async function remove(key) {
    return removeCached(state, init, key)
  }

  async function info() {
    await init()
    const prefs = readPrefs(state)
    applyPreferences(prefs)
    const active = state.activeJob
      ? {
          title: state.activeJob.track?.title || '',
          artist: state.activeJob.track?.artist || '',
          received: state.activeJob.progress?.received || 0,
          total: state.activeJob.progress?.total || 0,
        }
      : null
    const queued = [...state.pending.values()].slice(0, 5).map((job) => ({
      title: job.track?.title || '',
      artist: job.track?.artist || '',
    }))
    return {
      ok: true,
      enabled: prefs.enabled,
      limitBytes: prefs.limitBytes,
      usedBytes: state.totalBytes,
      count: state.entries.size,
      dir: state.cacheDir,
      active: state.activeJob ? 1 : 0,
      activeTrack: active,
      queued: state.pending.size,
      queuedTracks: queued,
    }
  }

  async function flush() {
    return flushCache(state)
  }

  async function whenIdle() {
    return waitCacheIdle(state)
  }

  /**
   * @param {import('electron').IpcMain} ipcMain
   * @param {{ isMainContentSender?: (event: import('electron').IpcMainInvokeEvent) => boolean, openDir?: (dir: string) => void | Promise<void> }} [options]
   */
  function register(ipcMain, options) {
    registerAudioCacheIpc(
      ipcMain,
      {
        clear,
        getCached,
        info,
        invalidate,
        list,
        put,
        remove,
        get dir() {
          return state.cacheDir
        },
      },
      options,
    )
  }

  return {
    applySettings: (/** @type {{ enabled?: boolean, limitGb?: number } | null} */ cache) =>
      applyPreferences({
        enabled: cache?.enabled !== false,
        limitBytes:
          fixedLimitBytes ||
          (typeof cache?.limitGb === 'number' && CACHE_LIMIT_GB.includes(cache.limitGb)
            ? cache.limitGb
            : CACHE_DEFAULT_LIMIT_GB) *
            1024 *
            1024 *
            1024,
      }),
    clear,
    get dir() {
      return state.cacheDir
    },
    flush,
    getCached,
    info,
    init,
    invalidate,
    list,
    put,
    register,
    remove,
    setDir,
    whenIdle,
  }
}

module.exports = {
  CACHE_DIR_NAME,
  CACHE_LIMIT_GB,
  CACHE_DEFAULT_LIMIT_GB,
  cacheKey,
  cacheKeyPrefix,
  createAudioCache,
  localAudioUrl,
  normalizeQuality,
  normalizeSource,
  pickExt,
  trackIdentity,
  validCacheFileName,
  validHttpUrl,
}
