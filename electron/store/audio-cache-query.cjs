/*
 * 在线音乐缓存 · 列表与删除查询
 *
 * 只暴露可读元数据；内部文件路径与落盘细节留在主模块。
 */
const { persistIndex, emitChanged, removeEntry } = require('./audio-cache-index.cjs')

/**
 * @typedef {import('./audio-cache-index.cjs').CacheState} CacheState
 */

/** @param {CacheState} state */
async function flushCache(state) {
  if (state.indexTimer) {
    clearTimeout(state.indexTimer)
    state.indexTimer = null
  }
  await persistIndex(state)
  await state.indexWriteChain
}

/** @param {CacheState} state */
async function waitCacheIdle(state) {
  while (state.activeJob || state.pending.size) {
    if (state.activeJob) {
      const done = state.activeJob.done
      if (done) await done.catch(() => {})
      else await new Promise((resolve) => setImmediate(resolve))
    } else {
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  await flushCache(state)
}

/**
 * @param {CacheState} state
 * @param {() => Promise<void>} init
 * @param {{ limit?: number }} [options]
 */
async function listCache(state, init, { limit = 200 } = {}) {
  await init()
  const max = Math.max(1, Math.min(500, Number(limit) || 200))
  const items = [...state.entries.entries()]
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
  return {
    ok: true,
    items,
    count: state.entries.size,
    usedBytes: state.totalBytes,
    limitBytes: state.limitBytes,
  }
}

/**
 * @param {CacheState} state
 * @param {() => Promise<void>} init
 * @param {string} key
 */
async function removeCached(state, init, key) {
  await init()
  if (typeof key !== 'string' || !key || key.length > 1024) return { ok: false, msg: '缓存标识无效' }
  const entry = state.entries.get(key)
  if (!entry) return { ok: false, msg: '缓存不存在或已删除' }
  const bytes = entry.size
  if (!(await removeEntry(state, key))) return { ok: false, msg: '缓存文件正被占用，稍后再试' }
  await persistIndex(state)
  emitChanged(state)
  return { ok: true, removed: 1, bytes }
}

module.exports = { flushCache, listCache, removeCached, waitCacheIdle }
