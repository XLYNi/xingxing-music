/* 应用设置：关窗行为、主题、字号、液态玻璃档位、各音源音质档位。存 userData/xx-app-settings.json；读入时按白名单收敛，坏值回落到默认。 */
const { errorMessage } = require('../lib/errors.cjs')
const { writeFileAtomic } = require('../lib/atomic-write.cjs')
const trustedPaths = require('./trusted-paths.cjs')
const { asRecord } = require('../lib/as-record.cjs')
const { loadAppSettings } = require('./settings-load.cjs')
const path = require('path')
const {
  APP_SETTINGS_FILE,
  APP_SETTINGS_SCHEMA,
  AUDIO_QUALITY_DEFAULT,
  CACHE_DEFAULT,
  DOWNLOAD_DEFAULT,
  LIBRARY_WATCH_DEFAULT,
  LYRICS_DEFAULT,
  LX_PLATFORM_IDS,
  PLAYBACK_DEFAULT,
  SHORTCUT_DEFAULT,
  SOURCES_DEFAULT,
  SYSTEM_DEFAULT,
  sanitizeAudioQuality,
  sanitizeCacheSettings,
  sanitizeDownloadSettings,
  sanitizeLibraryWatchSettings,
  sanitizeLyricsSettings,
  sanitizePlaybackSettings,
  sanitizeShortcuts,
  sanitizeSourceSettings,
  sanitizeSystemSettings,
  themeBackground,
} = require('./settings-sanitize.cjs')

/** @typedef {import('./settings-sanitize.cjs').AppSettings} AppSettings */
/** @typedef {import('./settings-sanitize.cjs').CacheSettings} CacheSettings */
/** @typedef {import('./settings-sanitize.cjs').DownloadSettings} DownloadSettings */
/**
 * @param {{
 *   getMainWindow: () => import('electron').BrowserWindow | null,
 *   getLyricsWindow: () => import('electron').BrowserWindow | null,
 *   getLyricsMenuWindow?: () => import('electron').BrowserWindow | null,
 *   onCloseActionChanged?: (action: 'quit' | 'tray') => void | Promise<void>,
 *   onMediaKeysChanged?: (enabled: boolean) => void | Promise<void>,
 *   onAutoLaunchChanged?: (enabled: boolean) => { ok?: boolean, msg?: string } | void | Promise<{ ok?: boolean, msg?: string } | void>,
 *   onGlobalShortcutsChanged?: (enabled: boolean) => void | Promise<void>,
 *   onDownloadSettingsChanged?: (settings: DownloadSettings) => void | Promise<void>,
 *   onCacheSettingsChanged?: (settings: CacheSettings) => void | Promise<void>,
 *   onLibraryWatchChanged?: (folders: string[]) => void | Promise<void>,
 *   getSystemDark?: () => boolean,
 * }} options
 */
function createSettings({
  getMainWindow,
  getLyricsWindow,
  getLyricsMenuWindow,
  onCloseActionChanged,
  onMediaKeysChanged,
  onAutoLaunchChanged,
  onGlobalShortcutsChanged,
  onDownloadSettingsChanged,
  onCacheSettingsChanged,
  onLibraryWatchChanged,
  // 主题设为「跟随系统」时，窗口底色要按当前系统明暗解析。默认值只为单测/无窗口场景兜底。
  getSystemDark = () => false,
}) {
  /** @type {AppSettings} */
  let appSettings = {
    closeAction: 'quit',
    theme: 'light',
    fontScale: 1,
    liquidGlass: 0.5,
    mediaKeys: false,
    reduceMotion: false,
    audioQuality: { ...AUDIO_QUALITY_DEFAULT },
    playback: { ...PLAYBACK_DEFAULT },
    downloads: { ...DOWNLOAD_DEFAULT },
    cache: { ...CACHE_DEFAULT },
    system: { ...SYSTEM_DEFAULT },
    sources: sanitizeSourceSettings(SOURCES_DEFAULT),
    libraryWatch: sanitizeLibraryWatchSettings(LIBRARY_WATCH_DEFAULT),
    shortcuts: { ...SHORTCUT_DEFAULT },
    lyrics: { ...LYRICS_DEFAULT },
  }
  /** @returns {void} */
  function writeAppSettings() {
    if (!writeFileAtomic(APP_SETTINGS_FILE, JSON.stringify(appSettings))) {
      throw new Error('设置文件写入失败')
    }
  }
  // 三个 UI 设置接口统一返回这一份 DTO，前端不需要猜哪个接口缺哪个字段。
  /** @returns {AppSettings} */
  function publicSettings() {
    return {
      closeAction: appSettings.closeAction,
      theme: appSettings.theme,
      fontScale: appSettings.fontScale,
      liquidGlass: appSettings.liquidGlass,
      mediaKeys: appSettings.mediaKeys,
      reduceMotion: appSettings.reduceMotion,
      audioQuality: appSettings.audioQuality,
      playback: appSettings.playback,
      downloads: appSettings.downloads,
      cache: appSettings.cache,
      system: appSettings.system,
      sources: appSettings.sources,
      libraryWatch: appSettings.libraryWatch,
      shortcuts: appSettings.shortcuts,
      lyrics: appSettings.lyrics,
      schemaVersion: appSettings.schemaVersion,
    }
  }
  // 模块加载期不做同步磁盘读取；拿到用户配置后再校验/迁移一次。
  async function load() {
    appSettings = await loadAppSettings(appSettings)
  }
  /**
   * @param {import('electron').IpcMain} ipcMain
   * @param {{ isMainContentSender: (event: import('electron').IpcMainInvokeEvent) => boolean }} options
   */
  function register(ipcMain, { isMainContentSender }) {
    // 桌面歌词窗不是主内容窗，但它必须能读写自己那份偏好；两个窗口都放行，其余窗口仍由 main.cjs 的注册层统一拒绝。
    /** @param {import('electron').IpcMainInvokeEvent} event */
    const isLyricsSender = (event) => {
      const lw = getLyricsWindow()
      if (lw && !lw.isDestroyed() && event?.sender === lw.webContents) return true
      const lm = getLyricsMenuWindow?.()
      return !!lm && !lm.isDestroyed() && event?.sender === lm.webContents
    }
    function broadcastLyricsPrefs() {
      const mw = getMainWindow()
      if (mw && !mw.isDestroyed()) mw.webContents.send('lyrics-settings-changed', appSettings.lyrics)
      const lw = getLyricsWindow()
      if (lw && !lw.isDestroyed()) lw.webContents.send('desktop-lyrics-settings', appSettings.lyrics)
      const lm = getLyricsMenuWindow?.()
      if (lm && !lm.isDestroyed()) lm.webContents.send('desktop-lyrics-settings', appSettings.lyrics)
    }

    ipcMain.handle('get-close-action', async () => appSettings.closeAction)
    ipcMain.handle('set-close-action', async (event, /** @type {{ action?: unknown }} */ { action } = {}) => {
      if (!isMainContentSender(event)) return { ok: false }
      if (action !== 'tray' && action !== 'quit') return { ok: false }
      const prevAction = appSettings.closeAction
      appSettings.closeAction = action
      try {
        writeAppSettings()
        await onCloseActionChanged?.(action)
        const win = getMainWindow()
        if (win && !win.isDestroyed()) win.webContents.send('close-action-changed', action)
        return { ok: true }
      } catch (err) {
        // 写盘失败必须回滚内存值，否则界面提示失败但行为已变。
        appSettings.closeAction = prevAction
        console.error('[星星Music] 关窗行为写入失败:', errorMessage(err))
        return { ok: false, msg: '设置保存失败' }
      }
    })
    // 主题 / 字号设置读写（与关窗行为共用 xx-app-settings.json）
    ipcMain.handle('get-ui-settings', async () => publicSettings())
    ipcMain.handle(
      'set-ui-settings',
      async (event, /** @type {{ patch?: unknown }} */ { patch: patchRaw } = {}) => {
        if (!isMainContentSender(event)) return { ok: false }
        const patch = asRecord(patchRaw)
        const systemPatch = asRecord(patch.system)
        if (!patchRaw || typeof patchRaw !== 'object') return { ok: false }
        const prev = JSON.parse(JSON.stringify(appSettings))
        if (patch.theme === 'dark' || patch.theme === 'light' || patch.theme === 'system') {
          appSettings.theme = patch.theme
          const win = getMainWindow()
          try {
            if (win && !win.isDestroyed())
              win.setBackgroundColor(themeBackground(appSettings.theme, getSystemDark()))
          } catch {}
          const lw = getLyricsWindow()
          try {
            if (lw && !lw.isDestroyed()) lw.setBackgroundColor('#00000000')
          } catch {}
        }
        if (typeof patch.fontScale === 'number' && [0.9, 1, 1.1, 1.2].includes(patch.fontScale)) {
          appSettings.fontScale = patch.fontScale
        }
        if (typeof patch.liquidGlass === 'number' && Number.isFinite(patch.liquidGlass)) {
          appSettings.liquidGlass = Math.min(1, Math.max(0, patch.liquidGlass))
        }
        if (typeof patch.reduceMotion === 'boolean') appSettings.reduceMotion = patch.reduceMotion
        if (typeof patch.mediaKeys === 'boolean') appSettings.mediaKeys = patch.mediaKeys
        if (patch.audioQuality && typeof patch.audioQuality === 'object') {
          // 部分 patch 只传一个音源时，未传的源必须保留原值，不能被重置成默认档。
          appSettings.audioQuality = sanitizeAudioQuality({
            ...appSettings.audioQuality,
            ...patch.audioQuality,
          })
        }
        if (patch.playback && typeof patch.playback === 'object') {
          appSettings.playback = sanitizePlaybackSettings({ ...appSettings.playback, ...patch.playback })
        }
        if (patch.downloads && typeof patch.downloads === 'object') {
          appSettings.downloads = sanitizeDownloadSettings(
            { ...appSettings.downloads, ...patch.downloads },
            { requireApproved: true },
          )
        }
        if (patch.cache && typeof patch.cache === 'object') {
          appSettings.cache = sanitizeCacheSettings(
            { ...appSettings.cache, ...patch.cache },
            { requireApproved: true },
          )
        }
        if (patch.system && typeof patch.system === 'object') {
          appSettings.system = sanitizeSystemSettings({ ...appSettings.system, ...patch.system })
        }
        if (patch.sources && typeof patch.sources === 'object') {
          appSettings.sources = sanitizeSourceSettings({ ...appSettings.sources, ...patch.sources })
        }
        if (patch.libraryWatch && typeof patch.libraryWatch === 'object') {
          appSettings.libraryWatch = sanitizeLibraryWatchSettings(
            {
              ...appSettings.libraryWatch,
              ...patch.libraryWatch,
            },
            { requireApproved: true },
          )
        }
        if (patch.shortcuts && typeof patch.shortcuts === 'object') {
          appSettings.shortcuts = sanitizeShortcuts({ ...appSettings.shortcuts, ...patch.shortcuts })
        }
        if (patch.lyrics && typeof patch.lyrics === 'object') {
          appSettings.lyrics = sanitizeLyricsSettings({ ...appSettings.lyrics, ...patch.lyrics })
        }
        try {
          // 先跑可能失败的运行时副作用，全部成功后再落盘；任何一步失败都回滚内存与已应用的副作用。
          if (typeof systemPatch.autoLaunch === 'boolean') {
            const applied = await onAutoLaunchChanged?.(appSettings.system.autoLaunch)
            if (applied && applied.ok === false) throw new Error(applied.msg || '开机自启设置失败')
          }
          if (patch.mediaKeys !== undefined) await onMediaKeysChanged?.(appSettings.mediaKeys)
          if (typeof systemPatch.globalShortcuts === 'boolean')
            await onGlobalShortcutsChanged?.(appSettings.system.globalShortcuts)
          if (patch.downloads) await onDownloadSettingsChanged?.(appSettings.downloads)
          if (patch.cache) await onCacheSettingsChanged?.(appSettings.cache)
          if (patch.libraryWatch) await onLibraryWatchChanged?.(appSettings.libraryWatch.folders)
          writeAppSettings()
          return {
            ok: true,
            settings: publicSettings(),
          }
        } catch (err) {
          appSettings = prev
          // 磁盘可能已写成功（写盘之后的步骤才失败）；把旧值重新原子写回，避免重启后新值复活。
          try {
            writeAppSettings()
          } catch {}
          const win = getMainWindow()
          try {
            if (win && !win.isDestroyed())
              win.setBackgroundColor(themeBackground(prev.theme, getSystemDark()))
          } catch {}
          // 内存与磁盘回滚后，系统注册项/监听器也要回到旧值。
          try {
            if (typeof systemPatch.autoLaunch === 'boolean')
              await onAutoLaunchChanged?.(prev.system.autoLaunch)
            if (patch.mediaKeys !== undefined) await onMediaKeysChanged?.(prev.mediaKeys)
            if (typeof systemPatch.globalShortcuts === 'boolean')
              await onGlobalShortcutsChanged?.(prev.system.globalShortcuts)
            if (patch.downloads) await onDownloadSettingsChanged?.(prev.downloads)
            if (patch.cache) await onCacheSettingsChanged?.(prev.cache)
            if (patch.libraryWatch) await onLibraryWatchChanged?.(prev.libraryWatch.folders)
          } catch {}
          console.error('[星星Music] UI 设置写入失败:', errorMessage(err))
          return { ok: false, msg: errorMessage(err) || '设置保存失败' }
        }
      },
    )

    // 恢复默认设置：只重置偏好，不动播放现场、歌单、曲库与下载文件。
    ipcMain.handle('reset-ui-settings', async (event) => {
      if (!isMainContentSender(event)) return { ok: false }
      const prev = JSON.parse(JSON.stringify(appSettings))
      appSettings = {
        ...appSettings,
        closeAction: 'quit',
        theme: 'light',
        fontScale: 1,
        liquidGlass: 0.5,
        mediaKeys: false,
        reduceMotion: false,
        audioQuality: { ...AUDIO_QUALITY_DEFAULT },
        playback: { ...PLAYBACK_DEFAULT },
        downloads: { ...DOWNLOAD_DEFAULT },
        cache: { ...CACHE_DEFAULT },
        system: { ...SYSTEM_DEFAULT },
        sources: sanitizeSourceSettings(SOURCES_DEFAULT),
        libraryWatch: sanitizeLibraryWatchSettings(LIBRARY_WATCH_DEFAULT),
        shortcuts: { ...SHORTCUT_DEFAULT },
        lyrics: { ...LYRICS_DEFAULT },
        schemaVersion: APP_SETTINGS_SCHEMA,
      }
      try {
        // 与 set-ui-settings 同一事务边界：副作用先成功，再落盘；失败时恢复旧值与旧副作用。
        await onCloseActionChanged?.(appSettings.closeAction)
        await onMediaKeysChanged?.(appSettings.mediaKeys)
        const auto = await onAutoLaunchChanged?.(appSettings.system.autoLaunch)
        if (auto && auto.ok === false) throw new Error(auto.msg || '开机自启设置失败')
        await onGlobalShortcutsChanged?.(appSettings.system.globalShortcuts)
        await onDownloadSettingsChanged?.(appSettings.downloads)
        await onCacheSettingsChanged?.(appSettings.cache)
        await onLibraryWatchChanged?.(appSettings.libraryWatch.folders)
        writeAppSettings()
      } catch (err) {
        appSettings = prev
        try {
          writeAppSettings()
        } catch {}
        try {
          await onCloseActionChanged?.(prev.closeAction)
          await onMediaKeysChanged?.(prev.mediaKeys)
          await onAutoLaunchChanged?.(prev.system.autoLaunch)
          await onGlobalShortcutsChanged?.(prev.system.globalShortcuts)
          await onDownloadSettingsChanged?.(prev.downloads)
          await onCacheSettingsChanged?.(prev.cache)
          await onLibraryWatchChanged?.(prev.libraryWatch.folders)
        } catch {}
        console.error('[星星Music] 重置设置写入失败:', errorMessage(err))
        return { ok: false, msg: '设置保存失败' }
      }
      try {
        const win = getMainWindow()
        if (win && !win.isDestroyed())
          win.setBackgroundColor(themeBackground(appSettings.theme, getSystemDark()))
        const lw = getLyricsWindow()
        if (lw && !lw.isDestroyed()) {
          lw.setAlwaysOnTop(appSettings.lyrics.pin, 'screen-saver')
          lw.webContents.send('desktop-lyrics-settings', appSettings.lyrics)
        }
        const lm = getLyricsMenuWindow?.()
        if (lm && !lm.isDestroyed()) lm.webContents.send('desktop-lyrics-settings', appSettings.lyrics)
      } catch {}
      return { ok: true, settings: publicSettings() }
    })

    // 桌面歌词偏好：主窗设置页与浮窗共用。浮窗自己改（字号/排版/锁定）也走这里，落盘后再广播，两个界面不会各说各话。
    ipcMain.handle('desktop-lyrics-prefs-get', async (event) => {
      if (!isMainContentSender(event) && !isLyricsSender(event)) return { ok: false }
      return { ok: true, lyrics: appSettings.lyrics }
    })
    ipcMain.handle(
      'desktop-lyrics-prefs-set',
      async (event, /** @type {{ patch?: unknown }} */ { patch: patchRaw } = {}) => {
        if (!isMainContentSender(event) && !isLyricsSender(event)) return { ok: false }
        const patch = asRecord(patchRaw)
        if (!patchRaw || typeof patchRaw !== 'object') return { ok: false }
        const prev = appSettings.lyrics
        const next = sanitizeLyricsSettings({ ...prev, ...patch, configured: true })
        appSettings.lyrics = next
        try {
          writeAppSettings()
        } catch (err) {
          appSettings.lyrics = prev
          console.error('[星星Music] 桌面歌词设置写入失败:', errorMessage(err))
          return { ok: false, msg: '设置保存失败' }
        }
        // 置顶是窗口属性，不只是偏好：写入时同步应用到浮窗，设置页开关能立即见效。
        if (patch.pin !== undefined) {
          const lw = getLyricsWindow()
          try {
            if (lw && !lw.isDestroyed()) lw.setAlwaysOnTop(next.pin, 'screen-saver')
          } catch {}
        }
        broadcastLyricsPrefs()
        return { ok: true, lyrics: next }
      },
    )
  }

  // 缓存目录只由主进程目录选择器写入；这里先登记为可信路径，再落盘。
  // 运行中的缓存实例仍指向旧目录，下次启动由 audioCache.setDir + migrateFrom 迁移。
  function setCacheDir(/** @type {string} */ dir) {
    const raw = String(dir || '')
      .trim()
      .replace(/\0/g, '')
    if (!raw || !path.isAbsolute(raw)) return { ok: false, msg: '缓存目录无效' }
    trustedPaths.approve(raw)
    const prev = appSettings.cache
    const next = sanitizeCacheSettings({ ...prev, dir: raw }, { requireApproved: true })
    if (!next.dir) return { ok: false, msg: '缓存目录未通过校验' }
    if (next.dir === prev.dir) return { ok: true, cache: next }
    appSettings.cache = next
    try {
      writeAppSettings()
    } catch (err) {
      appSettings.cache = prev
      return { ok: false, msg: errorMessage(err) || '设置保存失败' }
    }
    return { ok: true, cache: next }
  }

  function resetCacheDir() {
    const prev = appSettings.cache
    if (!prev.dir) return { ok: true, cache: prev }
    appSettings.cache = { ...prev, dir: '' }
    try {
      writeAppSettings()
    } catch (err) {
      appSettings.cache = prev
      return { ok: false, msg: errorMessage(err) || '设置保存失败' }
    }
    return { ok: true, cache: appSettings.cache }
  }

  // 托盘菜单只改这两个系统级开关；统一走这里做类型校验、落盘、副作用与广播，
  // 不再让托盘直接改内存对象绕过设置模块。
  async function updateTraySettings(/** @type {{ mediaKeys?: boolean, closeAction?: string }} */ patch = {}) {
    const prev = appSettings
    let next = { ...prev }
    if (patch.mediaKeys !== undefined) next.mediaKeys = patch.mediaKeys === true
    if (patch.closeAction !== undefined) next.closeAction = patch.closeAction === 'tray' ? 'tray' : 'quit'
    appSettings = next
    try {
      await onMediaKeysChanged?.(next.mediaKeys)
      await onCloseActionChanged?.(next.closeAction)
      writeAppSettings()
    } catch (err) {
      appSettings = prev
      try {
        await onMediaKeysChanged?.(prev.mediaKeys)
        await onCloseActionChanged?.(prev.closeAction)
      } catch {}
      return { ok: false, msg: errorMessage(err) || '设置保存失败' }
    }
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      if (patch.mediaKeys !== undefined) win.webContents.send('media-keys-changed', next.mediaKeys)
      if (patch.closeAction !== undefined) win.webContents.send('close-action-changed', next.closeAction)
    }
    return { ok: true, settings: next }
  }

  return {
    register,
    load,
    get: () => appSettings,
    write: writeAppSettings,
    updateTraySettings,
    setCacheDir,
    resetCacheDir,
    themeBackground,
  }
}

module.exports = {
  createSettings,
  sanitizeAudioQuality,
  sanitizeLyricsSettings,
  sanitizePlaybackSettings,
  sanitizeDownloadSettings,
  sanitizeCacheSettings,
  sanitizeSystemSettings,
  sanitizeSourceSettings,
  sanitizeLibraryWatchSettings,
  sanitizeShortcuts,
  LX_PLATFORM_IDS,
  themeBackground,
}
