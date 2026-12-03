/**
 * 应用设置状态
 *
 * 负责主题、字号、玻璃档位、音质、播放/下载/系统/音源偏好、监听目录、
 * 快捷键、媒体键与关窗行为。读取时先落默认值，再异步从主进程覆盖；
 * 写入采用乐观更新，保存失败回滚并向界面发 toast。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { FONT_SCALES, DEFAULT_FONT_SCALE } from '../lib/prefs.ts'
import { DEFAULT_AUDIO_QUALITY, normalizeAudioQuality } from '../lib/audioQuality.ts'
import { DEFAULT_SHORTCUTS, normalizeShortcuts } from '../lib/shortcutKeys.js'
import { PLAY_MODES } from '../lib/trackUtils.js'
import {
  DEFAULT_DOWNLOAD_PREFS,
  DEFAULT_GLASS_LEVEL,
  DEFAULT_LIBRARY_WATCH,
  DEFAULT_PLAYBACK_PREFS,
  DEFAULT_SOURCE_PREFS,
  DEFAULT_SYSTEM_PREFS,
  normalizeLibraryWatch,
  normalizeSourcePrefs,
} from '../lib/settingsNormalize.js'

/**
 * @typedef {Object} AppSettingsArgs
 * @property {import('react').MutableRefObject<boolean>} autoSkipFailedRef
 * @property {import('react').MutableRefObject<number>} fadeInMsRef
 * @property {import('react').MutableRefObject<number>} crossfadeMsRef
 * @property {import('react').MutableRefObject<boolean>} restoredRef
 * @property {(mode: string) => void} applyDefaultPlayMode
 * @property {(toast: import('../types/settings').ToastMessage) => void} setToast
 */

/**
 * @typedef {Object} UISettingsPayload
 * @property {string} [theme]
 * @property {number} [fontScale]
 * @property {number} [liquidGlass]
 * @property {boolean} [reduceTransparency]
 * @property {unknown} [audioQuality]
 * @property {Partial<import('../types/settings').PlaybackPrefs>} [playback]
 * @property {Partial<import('../types/settings').DownloadPrefs>} [downloads]
 * @property {Partial<import('../types/settings').SystemPrefs>} [system]
 * @property {unknown} [sources]
 * @property {unknown} [libraryWatch]
 * @property {unknown} [shortcuts]
 * @property {boolean} [mediaKeys]
 * @property {boolean} [reduceMotion]
 */

/** @param {AppSettingsArgs} args */
export default function useAppSettings({
  autoSkipFailedRef,
  fadeInMsRef,
  crossfadeMsRef,
  restoredRef,
  applyDefaultPlayMode,
  setToast,
}) {
  const [closeAction, setCloseActionState] = useState('quit')
  const [theme, setTheme] = useState('light')
  const [fontScale, setFontScale] = useState(1)
  const [liquidGlass, setLiquidGlass] = useState(DEFAULT_GLASS_LEVEL)
  // 各音源各自的音质档位：QQ/网易/汽水按官方叫法，落雪聚合按统一三档保存。
  const [audioQuality, setAudioQuality] = useState(() => normalizeAudioQuality(DEFAULT_AUDIO_QUALITY))
  const audioQualityRef = useRef(audioQuality)
  // 播放 / 下载 / 系统 / 辅助偏好都落在主进程的 xx-app-settings.json。
  const [playbackPrefs, setPlaybackPrefs] = useState(DEFAULT_PLAYBACK_PREFS)
  const playbackPrefsRef = useRef(playbackPrefs)
  const [downloadPrefs, setDownloadPrefs] = useState(DEFAULT_DOWNLOAD_PREFS)
  const downloadPrefsRef = useRef(downloadPrefs)
  const [systemPrefs, setSystemPrefs] = useState(DEFAULT_SYSTEM_PREFS)
  const systemPrefsRef = useRef(systemPrefs)
  const [sourcePrefs, setSourcePrefs] = useState(
    /** @type {{ enabled: Record<string, boolean>, order: string[] }} */ (DEFAULT_SOURCE_PREFS),
  )
  const sourcePrefsRef = useRef(sourcePrefs)
  const [libraryWatch, setLibraryWatch] = useState(
    /** @type {{ folders: string[] }} */ (DEFAULT_LIBRARY_WATCH),
  )
  const [shortcutsPrefs, setShortcutsPrefs] = useState(
    /** @type {Record<string, string>} */ (DEFAULT_SHORTCUTS),
  )
  const shortcutsPrefsRef = useRef(shortcutsPrefs)
  const [mediaKeys, setMediaKeys] = useState(false)
  const [reduceMotion, setReduceMotion] = useState(false)
  const [settingsReady, setSettingsReady] = useState(false)
  const glassSaveTimerRef = useRef(0)
  const glassSaveLevelRef = useRef(/** @type {number | null} */ (null))

  useEffect(() => {
    autoSkipFailedRef.current = playbackPrefs.autoSkipFailed === true
    fadeInMsRef.current = Number(playbackPrefs.fadeInMs) || 0
    crossfadeMsRef.current = Number(playbackPrefs.crossfadeMs) || 0
  }, [
    autoSkipFailedRef,
    fadeInMsRef,
    crossfadeMsRef,
    playbackPrefs.autoSkipFailed,
    playbackPrefs.fadeInMs,
    playbackPrefs.crossfadeMs,
  ])

  useEffect(() => {
    ElectronAPI()
      ?.getCloseAction?.()
      .then((/** @type {unknown} */ a) => {
        if (a === 'tray' || a === 'quit') setCloseActionState(a)
      })
      .catch(() => {})
    const off = ElectronAPI()?.onCloseActionChanged?.((/** @type {unknown} */ a) => {
      if (a === 'tray' || a === 'quit') setCloseActionState(a)
    })
    // 托盘也能改媒体键开关：没有订阅时设置页会一直显示旧值。
    const offMedia = ElectronAPI()?.onMediaKeysChanged?.((/** @type {unknown} */ v) =>
      setMediaKeys(v === true),
    )
    return () => {
      try {
        off?.()
      } catch (_) {}
      try {
        offMedia?.()
      } catch (_) {}
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--lg-level', String(DEFAULT_GLASS_LEVEL))
    ElectronAPI()
      ?.getUISettings?.()
      .then((/** @type {UISettingsPayload} */ s) => {
        const t = s?.theme === 'dark' ? 'dark' : 'light'
        const fontScaleValue = s?.fontScale
        const f =
          typeof fontScaleValue === 'number' && FONT_SCALES.includes(fontScaleValue)
            ? fontScaleValue
            : DEFAULT_FONT_SCALE
        const levelValue = s?.liquidGlass
        const storedLevel =
          typeof levelValue === 'number' && Number.isFinite(levelValue)
            ? levelValue
            : s?.reduceTransparency === true
              ? 1
              : DEFAULT_GLASS_LEVEL
        const lg = Math.min(1, Math.max(0, storedLevel))
        const aq = normalizeAudioQuality(s?.audioQuality)
        const pb = { ...DEFAULT_PLAYBACK_PREFS, ...(s?.playback || {}) }
        const dl = { ...DEFAULT_DOWNLOAD_PREFS, ...(s?.downloads || {}) }
        const sys = { ...DEFAULT_SYSTEM_PREFS, ...(s?.system || {}) }
        const srcPrefs = normalizeSourcePrefs(s?.sources)
        const watch = normalizeLibraryWatch(s?.libraryWatch)
        const keys = normalizeShortcuts(s?.shortcuts)
        const motion = s?.reduceMotion === true

        setTheme(t)
        setFontScale(f)
        setLiquidGlass(lg)
        setAudioQuality(aq)
        audioQualityRef.current = aq
        playbackPrefsRef.current = pb
        setPlaybackPrefs(pb)
        downloadPrefsRef.current = dl
        setDownloadPrefs(dl)
        systemPrefsRef.current = sys
        setSystemPrefs(sys)
        sourcePrefsRef.current = srcPrefs
        setSourcePrefs(srcPrefs)
        setLibraryWatch(watch)
        shortcutsPrefsRef.current = keys
        setShortcutsPrefs(keys)
        setMediaKeys(s?.mediaKeys === true)
        setReduceMotion(motion)
        // 续播快照稍后会覆盖 playMode；没有快照时，默认模式就是启动模式。
        if (Object.prototype.hasOwnProperty.call(PLAY_MODES, pb.defaultMode) && !restoredRef.current)
          applyDefaultPlayMode(pb.defaultMode)
        root.setAttribute('data-theme', t)
        root.setAttribute('data-reduce-motion', motion ? 'true' : 'false')
        root.style.setProperty('--fs', String(f))
        root.style.setProperty('--lg-level', String(lg))
        setSettingsReady(true)
      })
      .catch(() => setSettingsReady(true))
  }, [applyDefaultPlayMode, restoredRef])

  /** @type {(a: string) => Promise<void>} */
  const changeCloseAction = useCallback(
    async (a) => {
      const prev = closeAction
      setCloseActionState(a)
      const r = await ElectronAPI()?.setCloseAction?.(a)
      if (r && r.ok === false) {
        setCloseActionState(prev)
        setToast({ text: r.msg || '关窗行为保存失败' })
      }
    },
    [closeAction, setToast],
  )

  /** @type {(t: string) => Promise<void>} */
  const changeTheme = useCallback(
    async (t) => {
      const prev = theme
      setTheme(t)
      document.documentElement.setAttribute('data-theme', t)
      const r = await ElectronAPI()?.setUISettings?.({ theme: t })
      if (r && r.ok === false) {
        setTheme(prev)
        document.documentElement.setAttribute('data-theme', prev)
        setToast({ text: r.msg || '主题保存失败' })
      }
    },
    [theme, setToast],
  )

  /** @type {(f: number) => Promise<void>} */
  const changeFontScale = useCallback(
    async (f) => {
      const prev = fontScale
      setFontScale(f)
      document.documentElement.style.setProperty('--fs', String(f))
      const r = await ElectronAPI()?.setUISettings?.({ fontScale: f })
      if (r && r.ok === false) {
        setFontScale(prev)
        document.documentElement.style.setProperty('--fs', String(prev))
        setToast({ text: r.msg || '字号保存失败' })
      }
    },
    [fontScale, setToast],
  )

  // 连续滑杆会每帧发值；界面立即跟手，落盘合并到 160ms 之后，避免拖一次写几十次设置文件。
  /** @type {(v: unknown) => void} */
  const changeLiquidGlass = useCallback(
    (v) => {
      const level = Math.min(1, Math.max(0, Number(v) || 0))
      setLiquidGlass(level)
      glassSaveLevelRef.current = level
      document.documentElement.style.setProperty('--lg-level', String(level))
      if (glassSaveTimerRef.current) clearTimeout(glassSaveTimerRef.current)
      glassSaveTimerRef.current = setTimeout(() => {
        glassSaveTimerRef.current = 0
        Promise.resolve(ElectronAPI()?.setUISettings?.({ liquidGlass: level }))
          .then((r) => {
            if (r && r.ok === false) setToast({ text: r.msg || '液态玻璃档位保存失败' })
          })
          .catch(() => setToast({ text: '液态玻璃档位保存失败' }))
      }, 160)
    },
    [setToast],
  )

  // 防抖窗口内关闭窗口/切后台时必须补写最后档位；否则拖完立即退出会丢设置。
  useEffect(() => {
    const flush = () => {
      if (!glassSaveTimerRef.current) return
      clearTimeout(glassSaveTimerRef.current)
      glassSaveTimerRef.current = 0
      const level = glassSaveLevelRef.current
      if (level == null) return
      Promise.resolve(ElectronAPI()?.setUISettings?.({ liquidGlass: level })).catch(() => {})
    }
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [])

  /** @type {(source: string, value: string) => Promise<import('../types/settings').SettingsSaveResult | void>} */
  const changeAudioQuality = useCallback(
    (source, value) => {
      const next = normalizeAudioQuality({ ...audioQualityRef.current, [source]: value })
      audioQualityRef.current = next
      setAudioQuality(next)
      const saved = ElectronAPI()?.setUISettings?.({ audioQuality: next })
      // 把落盘结果返回给“切换当前曲音质”的调用方，避免保存失败仍提示切换成功。
      return Promise.resolve(saved)
        .then((r) => {
          if (r && r.ok === false) setToast({ text: r.msg || '音质设置保存失败' })
          return r
        })
        .catch(() => {
          setToast({ text: '音质设置保存失败' })
          return { ok: false }
        })
    },
    [setToast],
  )

  // 播放 / 下载 / 系统偏好共用一条“先乐观更新，写盘失败再回滚”的保存路径。
  /** @type {(patch: Record<string, unknown>, failMessage: string) => Promise<import('../types/settings').SettingsSaveResult>} */
  const saveSettingsPatch = useCallback(
    (patch, failMessage) =>
      Promise.resolve(ElectronAPI()?.setUISettings?.(patch))
        .then((r) => {
          if (r && r.ok === false) setToast({ text: r.msg || failMessage })
          return r || { ok: false }
        })
        .catch(() => {
          setToast({ text: failMessage })
          return { ok: false }
        }),
    [setToast],
  )

  /** @type {(patch: Partial<import('../types/settings').PlaybackPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changePlaybackPrefs = useCallback(
    async (patch) => {
      if (!patch || typeof patch !== 'object') return { ok: true }
      const prev = playbackPrefsRef.current
      const next = { ...prev, ...patch }
      playbackPrefsRef.current = next
      setPlaybackPrefs(next)
      const r = await saveSettingsPatch({ playback: patch }, '播放设置保存失败')
      if (r.ok === false) {
        playbackPrefsRef.current = prev
        setPlaybackPrefs(prev)
      }
      return r
    },
    [saveSettingsPatch],
  )

  /** @type {(patch: Partial<import('../types/settings').DownloadPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeDownloadPrefs = useCallback(
    async (patch) => {
      if (!patch || typeof patch !== 'object') return { ok: true }
      const prev = downloadPrefsRef.current
      const next = { ...prev, ...patch }
      downloadPrefsRef.current = next
      setDownloadPrefs(next)
      const r = await saveSettingsPatch({ downloads: patch }, '下载设置保存失败')
      if (r.ok === false) {
        downloadPrefsRef.current = prev
        setDownloadPrefs(prev)
      }
      return r
    },
    [saveSettingsPatch],
  )

  /** @type {(patch: Partial<import('../types/settings').SystemPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeSystemPrefs = useCallback(
    async (patch) => {
      if (!patch || typeof patch !== 'object') return { ok: true }
      const prev = systemPrefsRef.current
      const next = { ...prev, ...patch }
      systemPrefsRef.current = next
      setSystemPrefs(next)
      const r = await saveSettingsPatch({ system: patch }, '系统设置保存失败')
      if (r.ok === false) {
        systemPrefsRef.current = prev
        setSystemPrefs(prev)
      }
      return r
    },
    [saveSettingsPatch],
  )

  /** @type {(next: import('../types/settings').SourcePrefs) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeSourcePrefs = useCallback(
    async (next) => {
      const prev = sourcePrefsRef.current
      const clean = normalizeSourcePrefs(next)
      sourcePrefsRef.current = clean
      setSourcePrefs(clean)
      const r = await saveSettingsPatch({ sources: clean }, '音源设置保存失败')
      if (r.ok === false) {
        sourcePrefsRef.current = prev
        setSourcePrefs(prev)
      }
      return r
    },
    [saveSettingsPatch],
  )

  /** @type {(folders: string[]) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeLibraryWatch = useCallback(
    async (folders) => {
      const prev = libraryWatch
      const clean = normalizeLibraryWatch({ folders })
      setLibraryWatch(clean)
      const r = await saveSettingsPatch({ libraryWatch: clean }, '监听文件夹保存失败')
      if (r.ok === false) setLibraryWatch(prev)
      return r
    },
    [libraryWatch, saveSettingsPatch],
  )

  /** @type {(next: Record<string, string>) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeShortcuts = useCallback(
    async (next) => {
      const prev = shortcutsPrefsRef.current
      const clean = normalizeShortcuts(next)
      shortcutsPrefsRef.current = clean
      setShortcutsPrefs(clean)
      const r = await saveSettingsPatch({ shortcuts: clean }, '快捷键保存失败')
      if (r.ok === false) {
        shortcutsPrefsRef.current = prev
        setShortcutsPrefs(prev)
      }
      return r
    },
    [saveSettingsPatch],
  )

  /** @type {(on: boolean) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeMediaKeys = useCallback(
    async (on) => {
      const prev = mediaKeys
      setMediaKeys(on)
      const r = await saveSettingsPatch({ mediaKeys: on }, '媒体键设置保存失败')
      if (r.ok === false) setMediaKeys(prev)
      return r
    },
    [mediaKeys, saveSettingsPatch],
  )

  /** @type {(on: boolean) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeReduceMotion = useCallback(
    async (on) => {
      const prev = reduceMotion
      setReduceMotion(on)
      document.documentElement.setAttribute('data-reduce-motion', on ? 'true' : 'false')
      const r = await saveSettingsPatch({ reduceMotion: on }, '动效设置保存失败')
      if (r.ok === false) {
        setReduceMotion(prev)
        document.documentElement.setAttribute('data-reduce-motion', prev ? 'true' : 'false')
      }
      return r
    },
    [reduceMotion, saveSettingsPatch],
  )

  return {
    audioQuality,
    audioQualityRef,
    changeAudioQuality,
    changeCloseAction,
    changeDownloadPrefs,
    changeFontScale,
    changeLibraryWatch,
    changeLiquidGlass,
    changeMediaKeys,
    changePlaybackPrefs,
    changeReduceMotion,
    changeShortcuts,
    changeSourcePrefs,
    changeSystemPrefs,
    changeTheme,
    closeAction,
    downloadPrefs,
    fontScale,
    libraryWatch,
    liquidGlass,
    mediaKeys,
    playbackPrefs,
    reduceMotion,
    settingsReady,
    shortcutsPrefs,
    sourcePrefs,
    systemPrefs,
    theme,
  }
}
