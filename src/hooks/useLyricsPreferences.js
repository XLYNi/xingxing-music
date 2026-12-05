/*
 * 歌词偏好：时间轴偏移、桌面歌词开关与浮窗外观。
 *
 * 设置页、播放条和桌面歌词浮窗读写同一份主进程设置；这里集中处理
 * 乐观更新、失败回滚、跨窗口广播与隐藏事件。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { clampLyricOffset } from '../lib/lyricsOffset.js'

/** @typedef {import('../types/settings').LyricsPrefs} LyricsPrefs */
/** @typedef {import('../types/electronApi').LyricsSettingsResult} LyricsSettingsResult */

/** @param {{ setToast: (toast: { text: string }) => void }} args */
export default function useLyricsPreferences({ setToast }) {
  const [lyricOffset, setLyricOffset] = useState(0) // 歌词时间轴偏移（秒）
  const lyricOffsetReadyRef = useRef(false)
  const [desktopLyrics, setDesktopLyrics] = useState(false)
  const [lyricsPrefs, setLyricsPrefs] = useState({
    fontLevel: 0,
    scale: 1,
    layout: 'double',
    palette: 'dusk',
    locked: false,
    pin: true,
    opacity: 1,
  })
  const lyricsPrefsRef = useRef(lyricsPrefs)

  // 偏移是歌词偏好，持久化在 settings.lyrics.offset；重置设置能回到 0。
  useEffect(() => {
    let alive = true
    const api = ElectronAPI()
    if (!api?.getUISettings) {
      lyricOffsetReadyRef.current = true
      return undefined
    }
    Promise.resolve(api.getUISettings())
      .then((s) => {
        if (!alive) return
        const offset = s?.lyrics?.offset
        if (typeof offset === 'number' && Number.isFinite(offset)) setLyricOffset(clampLyricOffset(offset))
        lyricOffsetReadyRef.current = true
      })
      .catch(() => {
        if (alive) lyricOffsetReadyRef.current = true
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!lyricOffsetReadyRef.current) return undefined
    const timer = setTimeout(() => {
      Promise.resolve(ElectronAPI()?.setUISettings?.({ lyrics: { offset: lyricOffset } })).catch(() => {})
    }, 250)
    return () => clearTimeout(timer)
  }, [lyricOffset])

  // 桌面歌词偏好：浮窗与设置页读写主进程里的同一份，任一侧改动都会广播过来。
  useEffect(() => {
    const api = ElectronAPI()
    let alive = true
    api
      ?.desktopLyricsGetSettings?.()
      .then((/** @type {LyricsSettingsResult} */ r) => {
        if (!alive || !r || r.ok === false || !r.lyrics) return
        lyricsPrefsRef.current = { ...lyricsPrefsRef.current, ...r.lyrics }
        setLyricsPrefs(lyricsPrefsRef.current)
      })
      .catch(() => {})
    const off = api?.onDesktopLyricsSettings?.((/** @type {Partial<LyricsPrefs>} */ p) => {
      if (!p || typeof p !== 'object') return
      lyricsPrefsRef.current = { ...lyricsPrefsRef.current, ...p }
      setLyricsPrefs(lyricsPrefsRef.current)
    })
    return () => {
      alive = false
      off?.()
    }
  }, [])

  useEffect(() => {
    const off = ElectronAPI()?.onDesktopLyricsHidden?.(() => setDesktopLyrics(false))
    return () => off?.()
  }, [])

  // 浮窗可能已在别处开着（托盘/快捷键），挂载时向主进程对一次真实状态。
  // 只靠 useState(false) 会一直认为"没开"，useDesktopLyricsPush 就永不推数据，
  // 窗口留在屏幕上却是一块全透明的空白。
  useEffect(() => {
    let alive = true
    const api = ElectronAPI()
    if (!api?.desktopLyricsIsOpen) return () => {}
    Promise.resolve(api.desktopLyricsIsOpen())
      .then((open) => {
        if (alive && open === true) setDesktopLyrics(true)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  /** @returns {Promise<import('../types/settings').SettingsSaveResult>} */
  const changeLyricsPrefs = useCallback(
    (/** @type {Partial<LyricsPrefs>} */ patch) => {
      if (!patch || typeof patch !== 'object') return Promise.resolve({ ok: true })
      const api = ElectronAPI()
      if (!api?.desktopLyricsSetSettings) {
        return Promise.resolve({ ok: false, msg: '当前环境不支持桌面歌词设置' })
      }
      const prev = lyricsPrefsRef.current
      const next = { ...prev, ...patch }
      lyricsPrefsRef.current = next
      setLyricsPrefs(next)
      return Promise.resolve(api.desktopLyricsSetSettings(patch))
        .then((r) => {
          if (r && r.ok === false) {
            lyricsPrefsRef.current = prev
            setLyricsPrefs(prev)
            setToast({ text: r.msg || '桌面歌词设置保存失败' })
            return { ok: false, msg: r.msg || '桌面歌词设置保存失败' }
          }
          if (r?.lyrics) {
            lyricsPrefsRef.current = { ...lyricsPrefsRef.current, ...r.lyrics }
            setLyricsPrefs(lyricsPrefsRef.current)
          }
          return { ok: r?.ok !== false, msg: r?.msg }
        })
        .catch(() => {
          lyricsPrefsRef.current = prev
          setLyricsPrefs(prev)
          setToast({ text: '桌面歌词设置保存失败' })
          return { ok: false, msg: '桌面歌词设置保存失败' }
        })
    },
    [setToast],
  )

  // 设置页的「显示桌面歌词」开关：和播放条上的「词」按钮走同一对 IPC，只按主进程回执改状态。
  const toggleDesktopLyrics = useCallback(async (/** @type {boolean} */ show) => {
    const api = ElectronAPI()
    if (!api?.desktopLyricsOpen || !api?.desktopLyricsClose) return
    try {
      if (show) {
        const ok = await api.desktopLyricsOpen()
        if (ok === true) setDesktopLyrics(true)
      } else {
        const ok = await api.desktopLyricsClose()
        if (ok === true) setDesktopLyrics(false)
      }
    } catch (_) {
      /* 主进程窗口已销毁时保持原状态，由 onHidden 事件兜底 */
    }
  }, [])

  return {
    lyricOffset,
    setLyricOffset,
    desktopLyrics,
    setDesktopLyrics,
    lyricsPrefs,
    changeLyricsPrefs,
    toggleDesktopLyrics,
  }
}
