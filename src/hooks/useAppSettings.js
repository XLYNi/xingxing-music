/**
 * 应用设置状态
 *
 * 负责主题、字号、玻璃档位、音质、播放/下载/系统/音源偏好、监听目录、
 * 快捷键、媒体键与关窗行为。读取时先落默认值，再异步从主进程覆盖；
 * 写入采用乐观更新，保存失败回滚并向界面发 toast。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { FONT_SCALES, DEFAULT_FONT_SCALE } from '../lib/prefs.ts'
import { DEFAULT_AUDIO_QUALITY, normalizeAudioQuality } from '../lib/audioQuality.ts'
import { DEFAULT_SHORTCUTS, normalizeShortcuts } from '../lib/shortcutKeys.js'
import { PLAY_MODES } from '../lib/trackUtils.js'
import { applyUISettingsToDom, normalizeUISettingsPayload, resolveTheme } from '../lib/settingsLoad.js'
import { createOptimisticChanger, createSettingsPatchWriter } from '../lib/settingsSave.js'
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

/** 当前系统是否深色；没有 matchMedia 的环境（旧内核、单测）按浅色处理。 */
function prefersSystemDark() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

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
  // theme 存的是「偏好」：light / dark / system；实际生效的明暗由 systemDark 解析后得到。
  const [theme, setTheme] = useState('light')
  const [systemDark, setSystemDark] = useState(prefersSystemDark)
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
  // 主进程已确认落盘（或刚加载出来）的档位；保存失败时回滚到这里。
  const glassSavedLevelRef = useRef(DEFAULT_GLASS_LEVEL)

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

  // 「跟随系统」的响应源：Chromium 的 prefers-color-scheme 直接由 Electron nativeTheme 驱动，
  // 所以这里监听媒体查询即可覆盖系统改主题、日出日落定时切换，不需要主进程另发 IPC。
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    /** @param {MediaQueryListEvent} e */
    const onChange = (e) => setSystemDark(!!e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  // 系统明暗变了且当前确实是「跟随系统」时，立即切根节点，不等下次重渲染。
  useEffect(() => {
    if (theme !== 'system') return
    document.documentElement.setAttribute('data-theme', systemDark ? 'dark' : 'light')
  }, [theme, systemDark])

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
      .then((/** @type {import('../types/settings').UISettingsPayload} */ payload) => {
        const s = normalizeUISettingsPayload(payload)
        const fontScaleValue = payload?.fontScale
        const f =
          typeof fontScaleValue === 'number' && FONT_SCALES.includes(fontScaleValue)
            ? fontScaleValue
            : DEFAULT_FONT_SCALE
        setTheme(s.theme)
        setFontScale(f)
        setLiquidGlass(s.liquidGlass)
        glassSavedLevelRef.current = s.liquidGlass
        const aq = normalizeAudioQuality(payload?.audioQuality)
        setAudioQuality(aq)
        audioQualityRef.current = aq
        playbackPrefsRef.current = s.playback
        setPlaybackPrefs(s.playback)
        downloadPrefsRef.current = s.downloads
        setDownloadPrefs(s.downloads)
        systemPrefsRef.current = s.system
        setSystemPrefs(s.system)
        sourcePrefsRef.current = s.sources
        setSourcePrefs(s.sources)
        setLibraryWatch(s.libraryWatch)
        shortcutsPrefsRef.current = s.shortcuts
        setShortcutsPrefs(s.shortcuts)
        setMediaKeys(s.mediaKeys)
        setReduceMotion(s.reduceMotion)
        // 续播快照稍后会覆盖 playMode；没有快照时，默认模式就是启动模式。
        if (Object.prototype.hasOwnProperty.call(PLAY_MODES, s.playback.defaultMode) && !restoredRef.current)
          applyDefaultPlayMode(s.playback.defaultMode)
        applyUISettingsToDom(s, f, prefersSystemDark())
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
      const mode = t === 'dark' || t === 'system' ? t : 'light'
      const prev = theme
      // 先算出生效值再落到 DOM：data-theme 永远只能是 light/dark。
      /** @param {string} m */
      const apply = (m) =>
        document.documentElement.setAttribute('data-theme', resolveTheme(m, prefersSystemDark()))
      setTheme(mode)
      apply(mode)
      const r = await ElectronAPI()?.setUISettings?.({ theme: mode })
      if (r && r.ok === false) {
        setTheme(prev)
        apply(prev)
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
      // 保存失败时回滚到上一次落盘成功的档位；有新拖动时让最新那次保存收口，避免回滚覆盖。
      const fail = (/** @type {string} */ msg) => {
        setToast({ text: msg })
        if (glassSaveLevelRef.current !== level) return
        const saved = glassSavedLevelRef.current
        glassSaveLevelRef.current = saved
        setLiquidGlass(saved)
        document.documentElement.style.setProperty('--lg-level', String(saved))
      }
      if (glassSaveTimerRef.current) clearTimeout(glassSaveTimerRef.current)
      glassSaveTimerRef.current = setTimeout(() => {
        glassSaveTimerRef.current = 0
        Promise.resolve(ElectronAPI()?.setUISettings?.({ liquidGlass: level }))
          .then((r) => {
            if (r && r.ok === false) fail(r.msg || '液态玻璃档位保存失败')
            else glassSavedLevelRef.current = level
          })
          .catch(() => fail('液态玻璃档位保存失败'))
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
      const prev = audioQualityRef.current
      const next = normalizeAudioQuality({ ...prev, [source]: value })
      audioQualityRef.current = next
      setAudioQuality(next)
      // 保存失败时回滚；若期间已有更新的改动覆盖了 ref，则以最新一次为准，不回滚掉它。
      const rollback = () => {
        if (audioQualityRef.current !== next) return
        audioQualityRef.current = prev
        setAudioQuality(prev)
      }
      const saved = ElectronAPI()?.setUISettings?.({ audioQuality: next })
      // 把落盘结果返回给“切换当前曲音质”的调用方，避免保存失败仍提示切换成功。
      return Promise.resolve(saved)
        .then((r) => {
          if (r && r.ok === false) {
            rollback()
            setToast({ text: r.msg || '音质设置保存失败' })
          }
          return r
        })
        .catch(() => {
          rollback()
          setToast({ text: '音质设置保存失败' })
          return { ok: false }
        })
    },
    [setToast],
  )
  // 播放 / 下载 / 系统偏好只把 patch 发给主进程；音源与快捷键发归一化后的完整值。
  const savePatch = useMemo(() => createSettingsPatchWriter(setToast), [setToast])

  /** @type {(patch: Partial<import('../types/settings').PlaybackPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changePlaybackPrefs = useMemo(
    () =>
      createOptimisticChanger({
        ref: playbackPrefsRef,
        set: setPlaybackPrefs,
        key: 'playback',
        failMessage: '播放设置保存失败',
        save: savePatch,
      }),
    [savePatch],
  )

  /** @type {(patch: Partial<import('../types/settings').DownloadPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeDownloadPrefs = useMemo(
    () =>
      createOptimisticChanger({
        ref: downloadPrefsRef,
        set: setDownloadPrefs,
        key: 'downloads',
        failMessage: '下载设置保存失败',
        save: savePatch,
      }),
    [savePatch],
  )

  /** @type {(patch: Partial<import('../types/settings').SystemPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeSystemPrefs = useMemo(
    () =>
      createOptimisticChanger({
        ref: systemPrefsRef,
        set: setSystemPrefs,
        key: 'system',
        failMessage: '系统设置保存失败',
        save: savePatch,
      }),
    [savePatch],
  )

  /** @type {(next: import('../types/settings').SourcePrefs) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeSourcePrefs = useMemo(
    () =>
      createOptimisticChanger({
        ref: sourcePrefsRef,
        set: setSourcePrefs,
        key: 'sources',
        failMessage: '音源设置保存失败',
        save: savePatch,
        normalize: normalizeSourcePrefs,
        sendWhole: true,
      }),
    [savePatch],
  )

  /** @type {(folders: string[]) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeLibraryWatch = useCallback(
    async (folders) => {
      const prev = libraryWatch
      const clean = normalizeLibraryWatch({ folders })
      setLibraryWatch(clean)
      const r = await savePatch({ libraryWatch: clean }, '监听文件夹保存失败')
      if (r.ok === false) setLibraryWatch(prev)
      return r
    },
    [libraryWatch, savePatch],
  )

  /** @type {(next: Record<string, string>) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeShortcuts = useMemo(
    () =>
      createOptimisticChanger({
        ref: shortcutsPrefsRef,
        set: setShortcutsPrefs,
        key: 'shortcuts',
        failMessage: '快捷键保存失败',
        save: savePatch,
        normalize: normalizeShortcuts,
        sendWhole: true,
      }),
    [savePatch],
  )

  /** @type {(on: boolean) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeMediaKeys = useCallback(
    async (on) => {
      const prev = mediaKeys
      setMediaKeys(on)
      const r = await savePatch({ mediaKeys: on }, '媒体键设置保存失败')
      if (r.ok === false) setMediaKeys(prev)
      return r
    },
    [mediaKeys, savePatch],
  )

  /** @type {(on: boolean) => Promise<import('../types/settings').SettingsSaveResult>} */
  const changeReduceMotion = useCallback(
    async (on) => {
      const prev = reduceMotion
      setReduceMotion(on)
      document.documentElement.setAttribute('data-reduce-motion', on ? 'true' : 'false')
      const r = await savePatch({ reduceMotion: on }, '动效设置保存失败')
      if (r.ok === false) {
        setReduceMotion(prev)
        document.documentElement.setAttribute('data-reduce-motion', prev ? 'true' : 'false')
      }
      return r
    },
    [reduceMotion, savePatch],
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
    theme: resolveTheme(theme, systemDark),
    // 设置页需要看到用户选的是「跟随系统」还是显式浅/深；其余页面只关心最终生效值。
    themeMode: theme,
  }
}
