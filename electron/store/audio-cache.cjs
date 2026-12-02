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
const path = require('path')
const fs = require('fs')
const fsp = fs.promises
const crypto = require('crypto')
const { dataDir } = require('../data-path.cjs')
const { writeFileAtomicAsync } = require('../lib/atomic-write.cjs')
const { downloadTo: defaultDownloadTo } = require('../net/downloader.cjs')

const CACHE_VERSION = 1
const CACHE_DIR_NAME = path.join('cache', 'audio')
const INDEX_NAME = 'index.json'
const CACHE_DEFAULT_LIMIT_GB = 2
const CACHE_LIMIT_GB = [1, 2, 5, 10]
const CACHE_MAX_ENTRIES = 2000
const STALE_PART_MS = 24 * 60 * 60 * 1000
const MAX_TRACK_TEXT = 200
const MAX_URL_LENGTH = 4096
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.flac', '.wav', '.ogg', '.aac', '.opus', '.wma'])
const CACHE_SOURCES = new Set(['qq', 'netease', 'qishui', 'lx'])
const QUALITY_ALLOWLIST = {
  qq: ['standard', 'high', 'lossless'],
  netease: ['standard', 'higher', 'exhigh', 'lossless'],
  lx: ['standard', 'high', 'lossless'],
  qishui: ['standard', 'high'],
}

function cleanText(value, max = MAX_TRACK_TEXT) {
  const text = String(value == null ? '' : value)
  return Array.from(text)
    .map((ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('')
    .trim()
    .slice(0, max)
}

function normalizeSource(source) {
  return CACHE_SOURCES.has(source) ? source : ''
}

function normalizeQuality(source, quality) {
  const allowed = QUALITY_ALLOWLIST[source]
  const value = cleanText(quality, 32)
  if (!allowed) return 'standard'
  return allowed.includes(value) ? value : 'standard'
}

function trackIdentity(track) {
  const source = normalizeSource(track?.source)
  if (!source) return null
  const platform = source === 'lx' ? cleanText(track?.platform, 32) : ''
  const id = cleanText(track?.mid || track?.id || track?.key, 240)
  const fallback = `${cleanText(track?.title, 80)}|${cleanText(track?.artist, 80)}`
  const identity = id || fallback
  if (!identity) return null
  return { source, platform, identity }
}

function cacheKey(track, quality) {
  const info = trackIdentity(track)
  if (!info) return null
  return `${info.source}|${info.platform}|${info.identity}|${normalizeQuality(info.source, quality)}`
}

function cacheKeyPrefix(track) {
  const info = trackIdentity(track)
  if (!info) return ''
  return `${info.source}|${info.platform}|${info.identity}|`
}

function hashKey(key) {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)
}

function validHttpUrl(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_URL_LENGTH) return false
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch (_) {
    return false
  }
}

function isAudioFile(name) {
  return typeof name === 'string' && AUDIO_EXTS.has(path.extname(name).toLowerCase())
}

function validCacheFileName(name) {
  return typeof name === 'string' && /^[a-f0-9]{32}\.[a-z0-9]+$/.test(name) && isAudioFile(name)
}

function pickExt(finalUrl, contentType) {
  let ext = ''
  try {
    const m = new URL(finalUrl).pathname.match(/\.([a-zA-Z0-9]{2,5})$/)
    if (m) ext = '.' + m[1].toLowerCase()
  } catch (_) {}
  if (!AUDIO_EXTS.has(ext)) {
    const ct = String(contentType || '').toLowerCase()
    if (ct.includes('flac')) ext = '.flac'
    else if (ct.includes('wav')) ext = '.wav'
    else if (ct.includes('ogg')) ext = '.ogg'
    else if (ct.includes('mp4') || ct.includes('m4a') || ct.includes('aac')) ext = '.m4a'
    else if (ct.includes('mpeg') || ct.includes('mp3')) ext = '.mp3'
    else ext = '.mp3'
  }
  return ext
}

function localAudioUrl(file) {
  return 'local-audio:///' + encodeURIComponent(String(file))
}

function createAudioCache(
  /** @type {{ dir?: string, migrateFrom?: string, getSettings?: () => any, downloadTo?: Function, onCached?: Function, onChanged?: Function, maxBytes?: number }} */
  { dir, migrateFrom, getSettings, downloadTo = defaultDownloadTo, onCached, onChanged, maxBytes } = {},
) {
  let cacheDir = path.resolve(dir || path.join(dataDir(), CACHE_DIR_NAME))
  let indexFile = path.join(cacheDir, INDEX_NAME)
  // 自定义目录首次启动时，把旧默认目录里的索引与音频搬过来；搬完再读索引。
  let migrateSource = migrateFrom ? path.resolve(migrateFrom) : ''
  const fixedLimitBytes = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 0
  let entries = new Map()
  let totalBytes = 0
  let enabled = true
  let limitBytes = fixedLimitBytes || CACHE_DEFAULT_LIMIT_GB * 1024 * 1024 * 1024
  let generation = 0
  let activeJob = null
  let indexTimer = null
  let indexWriteChain = Promise.resolve()
  let initialized = null
  const pending = new Map()

  function readPrefs() {
    let cache = null
    try {
      cache = getSettings?.()?.cache || null
    } catch (_) {}
    const nextEnabled = cache?.enabled !== false
    const limitGb = CACHE_LIMIT_GB.includes(cache?.limitGb) ? cache.limitGb : CACHE_DEFAULT_LIMIT_GB
    return {
      enabled: nextEnabled,
      limitBytes: fixedLimitBytes || limitGb * 1024 * 1024 * 1024,
    }
  }

  function applyPrefs(prefs = readPrefs()) {
    const changed = enabled !== prefs.enabled || limitBytes !== prefs.limitBytes
    enabled = prefs.enabled
    limitBytes = prefs.limitBytes
    if (!enabled) {
      for (const job of pending.values()) {
        try {
          job.controller.abort()
        } catch (_) {}
      }
      pending.clear()
      if (activeJob) {
        try {
          activeJob.controller.abort()
        } catch (_) {}
      }
    }
    if (limitBytes < totalBytes) evict().catch(() => {})
    if (changed) emitChanged()
  }

  function emitChanged() {
    try {
      onChanged?.()
    } catch (_) {}
  }

  function scheduleIndexWrite() {
    if (indexTimer) return
    indexTimer = setTimeout(() => {
      indexTimer = null
      persistIndex().catch(() => {})
    }, 800)
  }

  function indexPayload() {
    const out = {}
    for (const key of [...entries.keys()].sort()) out[key] = entries.get(key)
    return JSON.stringify({ version: CACHE_VERSION, entries: out })
  }

  async function persistIndex() {
    const write = indexWriteChain.then(async () => {
      if (!(await writeFileAtomicAsync(indexFile, indexPayload()))) {
        throw new Error('缓存索引写入失败')
      }
    })
    indexWriteChain = write.catch(() => {})
    return write
  }

  async function removeEntry(key) {
    const entry = entries.get(key)
    if (!entry) return false
    const full = path.join(cacheDir, entry.file)
    try {
      await fsp.unlink(full)
    } catch (err) {
      // 文件已经不在时按删除成功处理；被播放器占用时保留索引，下一轮再清。
      if (err?.code !== 'ENOENT') return false
    }
    entries.delete(key)
    totalBytes = Math.max(0, totalBytes - entry.size)
    return true
  }

  async function evict() {
    if (totalBytes <= limitBytes && entries.size <= CACHE_MAX_ENTRIES) return
    const ordered = [...entries.entries()].sort((a, b) => a[1].atime - b[1].atime)
    for (const [key] of ordered) {
      if (totalBytes <= limitBytes && entries.size <= CACHE_MAX_ENTRIES) break
      // 删除失败（Windows 上可能被当前播放占用）跳过这一项继续尝试后面的文件，
      // 否则一个被锁定的文件会让缓存长期超限。
      await removeEntry(key)
    }
    scheduleIndexWrite()
    emitChanged()
  }

  async function cleanupStaleParts() {
    let names = []
    try {
      names = await fsp.readdir(cacheDir)
    } catch (_) {
      return
    }
    const cutoff = Date.now() - STALE_PART_MS
    await Promise.all(
      names
        .filter((name) => name.endsWith('.part'))
        .map(async (name) => {
          const full = path.join(cacheDir, name)
          try {
            const st = await fsp.stat(full)
            if (st.isFile() && st.mtimeMs < cutoff) await fsp.unlink(full)
          } catch (_) {}
        }),
    )
  }

  async function loadIndex() {
    await fsp.mkdir(cacheDir, { recursive: true })
    let parsed = null
    try {
      parsed = JSON.parse(await fsp.readFile(indexFile, 'utf8'))
    } catch (_) {}
    const rawEntries = parsed?.version === CACHE_VERSION && parsed?.entries ? parsed.entries : {}
    let changed = false
    for (const [key, raw] of Object.entries(rawEntries)) {
      if (typeof key !== 'string' || key.length > 1024 || !raw || typeof raw !== 'object') {
        changed = true
        continue
      }
      if (!validCacheFileName(raw.file)) {
        changed = true
        continue
      }
      const full = path.join(cacheDir, raw.file)
      let stat = null
      try {
        stat = await fsp.stat(full)
      } catch (_) {}
      if (!stat?.isFile() || stat.size <= 0) {
        changed = true
        continue
      }
      const entry = {
        file: raw.file,
        size: stat.size,
        atime: Number.isFinite(raw.atime) ? raw.atime : Date.now(),
        quality: cleanText(raw.quality, 32),
        source: cleanText(raw.source, 16),
        // 缓存管理列表需要可读信息；旧索引没有这些字段时留空，由 key 反推兜底。
        title: cleanText(raw.title, 200),
        artist: cleanText(raw.artist, 200),
        album: cleanText(raw.album, 200),
        platform: cleanText(raw.platform, 32),
        cachedAt: Number.isFinite(raw.cachedAt) ? raw.cachedAt : 0,
      }
      entries.set(key, entry)
      totalBytes += entry.size
      try {
        onCached?.(full)
      } catch (_) {}
      if (stat.size !== raw.size) changed = true
    }
    await cleanupStaleParts()
    if (limitBytes < totalBytes) await evict()
    if (changed) await persistIndex()
    return true
  }

  // 目录迁移只在“新目录还没有索引”时执行一次；搬完保留旧目录中的其他文件，只清掉已搬走的索引与音频。
  async function migrateLegacyDir() {
    if (!migrateSource || migrateSource === cacheDir) return
    const source = migrateSource
    migrateSource = ''
    let parsed = null
    try {
      parsed = JSON.parse(await fsp.readFile(path.join(source, INDEX_NAME), 'utf8'))
      await fsp.access(indexFile)
      return // 新目录已有索引，说明迁移过或用户已开始使用，不能覆盖
    } catch (_) {}
    const rawEntries = parsed?.version === CACHE_VERSION && parsed?.entries ? parsed.entries : null
    if (!rawEntries) return
    const names = [
      ...new Set(
        Object.values(rawEntries)
          .map((raw) => raw?.file)
          .filter(validCacheFileName),
      ),
    ]
    if (!names.length) return
    await fsp.mkdir(cacheDir, { recursive: true })
    for (const name of names) {
      const src = path.join(source, name)
      const dest = path.join(cacheDir, name)
      try {
        await fsp.access(src)
      } catch (_) {
        continue
      }
      try {
        await fsp.access(dest)
        continue // 目标已有同名文件，保留目标文件
      } catch (_) {}
      try {
        await fsp.rename(src, dest)
      } catch (err) {
        if (err?.code !== 'EXDEV') continue
        try {
          await fsp.copyFile(src, dest)
          await fsp.unlink(src)
        } catch (_) {}
      }
    }
    if (!(await writeFileAtomicAsync(indexFile, JSON.stringify(parsed)))) return
    await fsp.unlink(path.join(source, INDEX_NAME)).catch(() => {})
    await fsp.rmdir(source).catch(() => {})
  }

  function setDir(nextDir, /** @type {{ migrateFrom?: string }} */ { migrateFrom: nextMigrateFrom } = {}) {
    if (initialized) throw new Error('缓存已初始化，不能切换目录')
    cacheDir = path.resolve(nextDir || path.join(dataDir(), CACHE_DIR_NAME))
    indexFile = path.join(cacheDir, INDEX_NAME)
    migrateSource = nextMigrateFrom ? path.resolve(nextMigrateFrom) : ''
  }

  function init() {
    if (!initialized) {
      initialized = (async () => {
        try {
          await migrateLegacyDir()
          await loadIndex()
        } catch (err) {
          // 一次失败不能让 Promise 永久处于 rejected：清空后下次调用可重试。
          initialized = null
          console.error('[星星Music] 音乐缓存初始化失败:', err?.message || err)
          throw err
        }
      })()
      // 防止没有调用方 await 时产生 unhandled rejection；真实调用仍会收到拒绝。
      initialized.catch(() => {})
    }
    return initialized
  }

  async function getCached(track, quality) {
    await init()
    const prefs = readPrefs()
    applyPrefs(prefs)
    if (!prefs.enabled) return null
    const key = cacheKey(track, quality)
    if (!key) return null
    const entry = entries.get(key)
    if (!entry) return null
    const full = path.join(cacheDir, entry.file)
    let stat = null
    try {
      stat = await fsp.stat(full)
    } catch (_) {}
    if (!stat?.isFile() || stat.size <= 0) {
      await removeEntry(key)
      scheduleIndexWrite()
      emitChanged()
      return null
    }
    entry.atime = Date.now()
    entry.size = stat.size
    totalBytes = [...entries.values()].reduce((sum, item) => sum + item.size, 0)
    scheduleIndexWrite()
    return { path: full, size: entry.size, quality: quality || entry.quality, url: localAudioUrl(full) }
  }

  async function put(track, quality, url) {
    await init()
    const prefs = readPrefs()
    applyPrefs(prefs)
    if (!prefs.enabled) return { ok: false, disabled: true }
    const key = cacheKey(track, quality)
    if (!key) return { ok: false, msg: '曲目信息不足，无法缓存' }
    if (!validHttpUrl(url)) return { ok: false, msg: '缓存地址无效' }
    if (entries.has(key)) {
      const entry = entries.get(key)
      let stat = null
      try {
        stat = await fsp.stat(path.join(cacheDir, entry.file))
      } catch (_) {}
      if (stat?.isFile() && stat.size > 0) {
        entry.atime = Date.now()
        entry.size = stat.size
        scheduleIndexWrite()
        return { ok: true, cached: true, size: entry.size }
      }
      await removeEntry(key)
      scheduleIndexWrite()
    }
    if (pending.has(key)) return { ok: true, queued: true }
    const job = {
      key,
      track,
      quality: normalizeQuality(track.source, quality),
      url,
      controller: new AbortController(),
      generation,
      done: null,
      progress: { received: 0, total: 0 },
    }
    pending.set(key, job)
    pump()
    return { ok: true, queued: true }
  }

  function pump() {
    if (activeJob || !pending.size) return
    const prefs = readPrefs()
    applyPrefs(prefs)
    if (!prefs.enabled) {
      pending.clear()
      return
    }
    const job = pending.values().next().value
    pending.delete(job.key)
    activeJob = job
    job.done = (async () => {
      const base = hashKey(job.key)
      const tmp = path.join(cacheDir, `${base}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.part`)
      try {
        const info = await downloadTo(
          job.url,
          tmp,
          0,
          (p) => {
            job.progress = {
              received: Math.max(0, Number(p?.received) || 0),
              total: Math.max(0, Number(p?.total) || 0),
            }
          },
          job.controller.signal,
        )
        if (job.generation !== generation || !readPrefs().enabled) return
        const ext = pickExt(info?.finalUrl || job.url, info?.contentType)
        const dest = path.join(cacheDir, base + ext)
        let stat = null
        try {
          stat = await fsp.stat(dest)
        } catch (_) {}
        if (stat?.isFile()) {
          try {
            await fsp.unlink(dest)
          } catch (_) {}
        }
        await fsp.rename(tmp, dest)
        const finalStat = await fsp.stat(dest)
        if (!finalStat.isFile() || finalStat.size <= 0 || finalStat.size > limitBytes) {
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
        entries.set(job.key, entry)
        totalBytes += entry.size
        try {
          onCached?.(dest)
        } catch (_) {}
        await evict()
        await persistIndex()
        emitChanged()
      } catch (_) {
        // 缓存是旁路能力：网络失败、取消、磁盘不足都只放弃这一首，不影响播放。
      } finally {
        try {
          await fsp.unlink(tmp)
        } catch (_) {}
        if (activeJob === job) activeJob = null
        pump()
      }
    })()
    job.done.catch(() => {})
  }

  async function invalidate(track, quality) {
    await init()
    const exact = quality ? cacheKey(track, quality) : ''
    const prefix = cacheKeyPrefix(track)
    if (!exact && !prefix) return { ok: false }
    let removed = 0
    for (const key of [...entries.keys()]) {
      if (exact ? key === exact : key.startsWith(prefix)) {
        if (await removeEntry(key)) removed += 1
      }
    }
    if (removed) {
      await persistIndex()
      emitChanged()
    }
    return { ok: true, removed }
  }

  async function clear() {
    await init()
    generation += 1
    for (const job of pending.values()) {
      try {
        job.controller.abort()
      } catch (_) {}
    }
    pending.clear()
    if (activeJob) {
      try {
        activeJob.controller.abort()
      } catch (_) {}
      try {
        await activeJob.done
      } catch (_) {}
    }
    let removed = 0
    let bytes = 0
    for (const key of [...entries.keys()]) {
      const entry = entries.get(key)
      bytes += entry?.size || 0
      if (await removeEntry(key)) removed += 1
    }
    try {
      const names = await fsp.readdir(cacheDir)
      await Promise.all(
        names
          .filter((name) => name.endsWith('.part'))
          .map((name) => fsp.unlink(path.join(cacheDir, name)).catch(() => {})),
      )
    } catch (_) {}
    await persistIndex()
    emitChanged()
    return { ok: true, removed, bytes }
  }

  // 设置页缓存列表：按最近使用排序，只暴露可读元数据，不把内部文件路径交给渲染层。
  async function list({ limit = 200 } = {}) {
    await init()
    const max = Math.max(1, Math.min(500, Number(limit) || 200))
    const items = [...entries.entries()]
      .sort((a, b) => (b[1].atime || 0) - (a[1].atime || 0))
      .slice(0, max)
      .map(([key, entry]) => {
        const parts = String(key).split('|')
        return {
          key,
          title: entry.title || '',
          artist: entry.artist || '',
          album: entry.album || '',
          source: entry.source || parts[0] || '',
          platform: entry.platform || parts[1] || '',
          quality: entry.quality || parts[3] || '',
          size: entry.size,
          atime: entry.atime,
          cachedAt: entry.cachedAt || entry.atime,
        }
      })
    return { ok: true, items, count: entries.size, usedBytes: totalBytes, limitBytes }
  }

  async function remove(key) {
    await init()
    if (typeof key !== 'string' || !key || key.length > 1024) return { ok: false, msg: '缓存标识无效' }
    const entry = entries.get(key)
    if (!entry) return { ok: false, msg: '缓存不存在或已删除' }
    const bytes = entry.size
    if (!(await removeEntry(key))) return { ok: false, msg: '缓存文件正被占用，稍后再试' }
    await persistIndex()
    emitChanged()
    return { ok: true, removed: 1, bytes }
  }

  async function info() {
    await init()
    const prefs = readPrefs()
    applyPrefs(prefs)
    const active = activeJob
      ? {
          title: activeJob.track?.title || '',
          artist: activeJob.track?.artist || '',
          received: activeJob.progress?.received || 0,
          total: activeJob.progress?.total || 0,
        }
      : null
    const queued = [...pending.values()].slice(0, 5).map((job) => ({
      title: job.track?.title || '',
      artist: job.track?.artist || '',
    }))
    return {
      ok: true,
      enabled: prefs.enabled,
      limitBytes: prefs.limitBytes,
      usedBytes: totalBytes,
      count: entries.size,
      dir: cacheDir,
      active: activeJob ? 1 : 0,
      activeTrack: active,
      queued: pending.size,
      queuedTracks: queued,
    }
  }

  async function flush() {
    if (indexTimer) {
      clearTimeout(indexTimer)
      indexTimer = null
    }
    await persistIndex()
    await indexWriteChain
  }

  async function whenIdle() {
    while (activeJob || pending.size) {
      if (activeJob) await activeJob.done.catch(() => {})
      else await new Promise((resolve) => setImmediate(resolve))
    }
    await flush()
  }

  return {
    applySettings: (cache) =>
      applyPrefs({
        enabled: cache?.enabled !== false,
        limitBytes:
          fixedLimitBytes ||
          (CACHE_LIMIT_GB.includes(cache?.limitGb) ? cache.limitGb : CACHE_DEFAULT_LIMIT_GB) *
            1024 *
            1024 *
            1024,
      }),
    clear,
    get dir() {
      return cacheDir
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

  function register(
    ipcMain,
    /** @type {{ isMainContentSender?: Function, openDir?: Function }} */
    { isMainContentSender, openDir } = {},
  ) {
    const allowed = (event) =>
      typeof isMainContentSender === 'function' ? isMainContentSender(event) : false
    ipcMain.handle(
      'audio-cache-get',
      async (event, /** @type {{ track?: any, quality?: any }} */ { track, quality } = {}) => {
        if (!allowed(event)) return { ok: false }
        const hit = await getCached(track, quality)
        return hit ? { ok: true, url: hit.url, quality: hit.quality, size: hit.size } : { ok: false }
      },
    )
    ipcMain.handle(
      'audio-cache-put',
      async (
        event,
        /** @type {{ track?: any, quality?: any, url?: any }} */ { track, quality, url } = {},
      ) => {
        if (!allowed(event)) return { ok: false }
        return put(track, quality, url)
      },
    )
    ipcMain.handle(
      'audio-cache-invalidate',
      async (event, /** @type {{ track?: any, quality?: any }} */ { track, quality } = {}) => {
        if (!allowed(event)) return { ok: false }
        return invalidate(track, quality)
      },
    )
    ipcMain.handle('audio-cache-info', async (event) => {
      if (!allowed(event)) return { ok: false }
      return info()
    })
    ipcMain.handle('audio-cache-list', async (event, /** @type {{ limit?: any }} */ { limit } = {}) => {
      if (!allowed(event)) return { ok: false }
      return list({ limit })
    })
    ipcMain.handle('audio-cache-remove', async (event, /** @type {{ key?: any }} */ { key } = {}) => {
      if (!allowed(event)) return { ok: false }
      return remove(key)
    })
    ipcMain.handle('audio-cache-clear', async (event) => {
      if (!allowed(event)) return { ok: false }
      return clear()
    })
    ipcMain.handle('audio-cache-open', async (event) => {
      if (!allowed(event)) return { ok: false }
      try {
        await fsp.mkdir(cacheDir, { recursive: true })
        if (typeof openDir === 'function') await openDir(cacheDir)
        return { ok: true, dir: cacheDir }
      } catch (err) {
        return { ok: false, msg: err?.message || '打开缓存目录失败' }
      }
    })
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
