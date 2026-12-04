/*
 * 在线音乐缓存 · IPC 面
 *
 * 只做 sender 校验与参数解包，调用 audio-cache.cjs 暴露的缓存方法。
 */
const fsp = require('fs').promises
const { errorMessage } = require('../lib/errors.cjs')

/**
 * @typedef {{
 *   clear: () => Promise<unknown>,
 *   getCached: (track: unknown, quality: unknown) => Promise<{ url: string, quality: string, size: number } | null>,
 *   info: () => Promise<unknown>,
 *   invalidate: (track: unknown, quality: unknown) => Promise<unknown>,
 *   list: (options?: { limit?: number }) => Promise<unknown>,
 *   put: (track: unknown, quality: unknown, url: unknown) => Promise<unknown>,
 *   remove: (key: string) => Promise<unknown>,
 * }} CacheApi
 */

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {CacheApi & { dir: string }} cache
 * @param {{ isMainContentSender?: (event: import('electron').IpcMainInvokeEvent) => boolean, openDir?: (dir: string) => void | Promise<void> }} [options]
 */
function registerAudioCacheIpc(ipcMain, cache, { isMainContentSender, openDir } = {}) {
  /** @param {import('electron').IpcMainInvokeEvent} event */
  const allowed = (event) => (typeof isMainContentSender === 'function' ? isMainContentSender(event) : false)
  ipcMain.handle(
    'audio-cache-get',
    async (event, /** @type {{ track?: unknown, quality?: unknown }} */ { track, quality } = {}) => {
      if (!allowed(event)) return { ok: false }
      const hit = await cache.getCached(track, quality)
      return hit ? { ok: true, url: hit.url, quality: hit.quality, size: hit.size } : { ok: false }
    },
  )
  ipcMain.handle(
    'audio-cache-put',
    async (
      event,
      /** @type {{ track?: unknown, quality?: unknown, url?: unknown }} */ { track, quality, url } = {},
    ) => {
      if (!allowed(event)) return { ok: false }
      return cache.put(track, quality, url)
    },
  )
  ipcMain.handle(
    'audio-cache-invalidate',
    async (event, /** @type {{ track?: unknown, quality?: unknown }} */ { track, quality } = {}) => {
      if (!allowed(event)) return { ok: false }
      return cache.invalidate(track, quality)
    },
  )
  ipcMain.handle('audio-cache-info', async (event) => {
    if (!allowed(event)) return { ok: false }
    return cache.info()
  })
  ipcMain.handle('audio-cache-list', async (event, /** @type {{ limit?: number }} */ { limit } = {}) => {
    if (!allowed(event)) return { ok: false }
    return cache.list({ limit })
  })
  ipcMain.handle('audio-cache-remove', async (event, /** @type {{ key?: string }} */ { key } = {}) => {
    if (!allowed(event)) return { ok: false }
    if (typeof key !== 'string') return { ok: false }
    return cache.remove(key)
  })
  ipcMain.handle('audio-cache-clear', async (event) => {
    if (!allowed(event)) return { ok: false }
    return cache.clear()
  })
  ipcMain.handle('audio-cache-open', async (event) => {
    if (!allowed(event)) return { ok: false }
    try {
      await fsp.mkdir(cache.dir, { recursive: true })
      if (typeof openDir === 'function') await openDir(cache.dir)
      return { ok: true, dir: cache.dir }
    } catch (err) {
      return { ok: false, msg: errorMessage(err) || '打开缓存目录失败' }
    }
  })
}

module.exports = { registerAudioCacheIpc }
