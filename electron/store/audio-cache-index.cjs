/*
 * 在线音乐缓存 · 索引与磁盘生命周期
 *
 * 所有函数接收同一个可变 state（由 audio-cache.cjs 创建），负责索引读写、
 * 目录迁移、过期清理与容量淘汰；主模块只编排播放旁路的读写队列。
 */
const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const { writeFileAtomicAsync } = require('../lib/atomic-write.cjs')
const { asRecord } = require('../lib/as-record.cjs')
const {
  CACHE_DEFAULT_LIMIT_GB,
  CACHE_LIMIT_GB,
  CACHE_MAX_ENTRIES,
  CACHE_VERSION,
  INDEX_NAME,
  STALE_PART_MS,
  cleanText,
  validCacheFileName,
} = require('./audio-cache-utils.cjs')

/**
 * @typedef {import('./audio-cache-utils.cjs').CacheEntry} CacheEntry
 * @typedef {import('./audio-cache-utils.cjs').CacheJob} CacheJob
 * @typedef {{
 *   cacheDir: string,
 *   indexFile: string,
 *   entries: Map<string, CacheEntry>,
 *   totalBytes: number,
 *   enabled: boolean,
 *   limitBytes: number,
 *   generation: number,
 *   activeJob: CacheJob | null,
 *   indexTimer: NodeJS.Timeout | null,
 *   indexWriteChain: Promise<unknown>,
 *   initialized: Promise<void> | null,
 *   pending: Map<string, CacheJob>,
 *   migrateSource: string,
 *   fixedLimitBytes: number,
 *   getSettings?: () => { cache?: { enabled?: boolean, limitGb?: number } },
 *   onCached?: (file: string) => void,
 *   onChanged?: () => void,
 * }} CacheState
 */

/** @param {unknown} err @param {string} code */
function isErrno(err, code) {
  return err instanceof Error && /** @type {NodeJS.ErrnoException} */ (err).code === code
}

/** @param {CacheState} state */
function readPrefs(state) {
  /** @type {{ enabled?: boolean, limitGb?: number } | null} */
  let cache = null
  try {
    cache = state.getSettings?.()?.cache || null
  } catch {}
  const nextEnabled = cache?.enabled !== false
  const limitGbValue = cache?.limitGb
  const limitGb =
    typeof limitGbValue === 'number' && CACHE_LIMIT_GB.includes(limitGbValue)
      ? limitGbValue
      : CACHE_DEFAULT_LIMIT_GB
  return {
    enabled: nextEnabled,
    limitBytes: state.fixedLimitBytes || limitGb * 1024 * 1024 * 1024,
  }
}

/** @param {CacheState} state */
function emitChanged(state) {
  try {
    state.onChanged?.()
  } catch {}
}

/** @param {CacheState} state @param {{ enabled: boolean, limitBytes: number }} prefs */
function applyPrefs(state, prefs = readPrefs(state)) {
  const changed = state.enabled !== prefs.enabled || state.limitBytes !== prefs.limitBytes
  state.enabled = prefs.enabled
  state.limitBytes = prefs.limitBytes
  if (!state.enabled) {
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
    }
  }
  if (state.limitBytes < state.totalBytes) evict(state).catch(() => {})
  if (changed) emitChanged(state)
}

/** @param {CacheState} state */
function scheduleIndexWrite(state) {
  if (state.indexTimer) return
  state.indexTimer = setTimeout(() => {
    state.indexTimer = null
    persistIndex(state).catch(() => {})
  }, 800)
}

/** @param {CacheState} state */
function indexPayload(state) {
  const out = Object.fromEntries(state.entries)
  return JSON.stringify({ version: CACHE_VERSION, entries: out })
}

/** @param {CacheState} state */
async function persistIndex(state) {
  const write = state.indexWriteChain.then(async () => {
    if (!(await writeFileAtomicAsync(state.indexFile, indexPayload(state)))) {
      throw new Error('缓存索引写入失败')
    }
  })
  state.indexWriteChain = write.catch(() => {})
  return write
}

/** @param {CacheState} state @param {string} key */
async function removeEntry(state, key) {
  const entry = state.entries.get(key)
  if (!entry) return false
  const full = path.join(state.cacheDir, entry.file)
  try {
    await fsp.unlink(full)
  } catch (err) {
    // 文件已经不在时按删除成功处理；被播放器占用时保留索引，下一轮再清。
    if (!isErrno(err, 'ENOENT')) return false
  }
  state.entries.delete(key)
  state.totalBytes = Math.max(0, state.totalBytes - entry.size)
  return true
}

/** @param {CacheState} state */
async function evict(state) {
  if (state.totalBytes <= state.limitBytes && state.entries.size <= CACHE_MAX_ENTRIES) return
  const ordered = [...state.entries.entries()].sort((a, b) => a[1].atime - b[1].atime)
  for (const [key] of ordered) {
    if (state.totalBytes <= state.limitBytes && state.entries.size <= CACHE_MAX_ENTRIES) break
    // 删除失败（Windows 上可能被当前播放占用）跳过这一项继续尝试后面的文件，
    // 否则一个被锁定的文件会让缓存长期超限。
    await removeEntry(state, key)
  }
  scheduleIndexWrite(state)
  emitChanged(state)
}

/** @param {CacheState} state */
async function cleanupStaleParts(state) {
  /** @type {string[]} */
  let names = []
  try {
    names = await fsp.readdir(state.cacheDir)
  } catch {
    return
  }
  const cutoff = Date.now() - STALE_PART_MS
  await Promise.all(
    names
      .filter((name) => name.endsWith('.part'))
      .map(async (name) => {
        const full = path.join(state.cacheDir, name)
        try {
          const st = await fsp.stat(full)
          if (st.isFile() && st.mtimeMs < cutoff) await fsp.unlink(full)
        } catch {}
      }),
  )
}

/** @param {CacheState} state */
async function loadIndex(state) {
  await fsp.mkdir(state.cacheDir, { recursive: true })
  /** @type {unknown} */
  let parsed = null
  try {
    parsed = JSON.parse(await fsp.readFile(state.indexFile, 'utf8'))
  } catch {}
  const parsedRecord = asRecord(parsed)
  const rawEntries =
    parsedRecord.version === CACHE_VERSION
      ? asRecord(parsedRecord.entries)
      : /** @type {Record<string, unknown>} */ ({})
  let changed = false
  for (const [key, rawValue] of Object.entries(rawEntries)) {
    const raw = asRecord(rawValue)
    if (typeof key !== 'string' || key.length > 1024 || !rawValue || typeof rawValue !== 'object') {
      changed = true
      continue
    }
    if (!validCacheFileName(raw.file)) {
      changed = true
      continue
    }
    const full = path.join(state.cacheDir, String(raw.file))
    let stat = null
    try {
      stat = await fsp.stat(full)
    } catch {}
    if (!stat?.isFile() || stat.size <= 0) {
      changed = true
      continue
    }
    /** @type {CacheEntry} */
    const entry = {
      file: String(raw.file),
      size: stat.size,
      atime: Number.isFinite(Number(raw.atime)) ? Number(raw.atime) : Date.now(),
      quality: cleanText(raw.quality, 32),
      source: cleanText(raw.source, 16),
      // 缓存管理列表需要可读信息；旧索引没有这些字段时留空，由 key 反推兜底。
      title: cleanText(raw.title, 200),
      artist: cleanText(raw.artist, 200),
      album: cleanText(raw.album, 200),
      platform: cleanText(raw.platform, 32),
      cachedAt: Number.isFinite(Number(raw.cachedAt)) ? Number(raw.cachedAt) : 0,
    }
    state.entries.set(key, entry)
    state.totalBytes += entry.size
    try {
      state.onCached?.(full)
    } catch {}
    if (stat.size !== Number(raw.size)) changed = true
  }
  await cleanupStaleParts(state)
  if (state.limitBytes < state.totalBytes) await evict(state)
  if (changed) await persistIndex(state)
  return true
}

// 目录迁移只在“新目录还没有索引”时执行一次；搬完保留旧目录中的其他文件，只清掉已搬走的索引与音频。
/** @param {CacheState} state */
async function migrateLegacyDir(state) {
  if (!state.migrateSource || state.migrateSource === state.cacheDir) return
  const source = state.migrateSource
  state.migrateSource = ''
  /** @type {unknown} */
  let parsed = null
  try {
    parsed = JSON.parse(await fsp.readFile(path.join(source, INDEX_NAME), 'utf8'))
    await fsp.access(state.indexFile)
    return // 新目录已有索引，说明迁移过或用户已开始使用，不能覆盖
  } catch {}
  const parsedRecord = asRecord(parsed)
  const rawEntries = parsedRecord.version === CACHE_VERSION ? asRecord(parsedRecord.entries) : null
  if (!rawEntries) return
  const names = [
    ...new Set(
      Object.values(rawEntries)
        .map((raw) => String(asRecord(raw).file))
        .filter(validCacheFileName),
    ),
  ]
  if (!names.length) return
  await fsp.mkdir(state.cacheDir, { recursive: true })
  for (const name of names) {
    const src = path.join(source, name)
    const dest = path.join(state.cacheDir, name)
    try {
      await fsp.access(src)
    } catch {
      continue
    }
    try {
      await fsp.access(dest)
      continue // 目标已有同名文件，保留目标文件
    } catch {}
    try {
      await fsp.rename(src, dest)
    } catch (err) {
      if (!isErrno(err, 'EXDEV')) continue
      try {
        await fsp.copyFile(src, dest)
        await fsp.unlink(src)
      } catch {}
    }
  }
  if (!(await writeFileAtomicAsync(state.indexFile, JSON.stringify(parsed)))) return
  await fsp.unlink(path.join(source, INDEX_NAME)).catch(() => {})
  await fsp.rmdir(source).catch(() => {})
}

module.exports = {
  applyPrefs,
  emitChanged,
  evict,
  loadIndex,
  migrateLegacyDir,
  persistIndex,
  readPrefs,
  removeEntry,
  scheduleIndexWrite,
}
