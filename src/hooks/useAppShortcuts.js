import { useEffect } from 'react'
import { DEFAULT_SHORTCUTS, matchesShortcut } from '../lib/shortcutKeys.js'

/**
 * @typedef {{
 *   audioRef: import('react').RefObject<HTMLAudioElement | null>,
 *   volumeRef: import('react').MutableRefObject<number>,
 *   searchInputRef: import('react').RefObject<HTMLInputElement | null>,
 *   closeStageRef: import('react').MutableRefObject<() => void>,
 *   selectNav: (view: string) => void,
 *   togglePlay: () => void,
 *   nextTrack: () => void,
 *   prevTrack: () => void,
 *   setVolume: (value: number) => void,
 *   setMuted: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setVolHint: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   view: string,
 *   overlayOpen: boolean,
 *   closeTopOverlay: () => void,
 *   showShortcuts: boolean,
 *   setShowShortcuts: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   shortcuts: Record<string, string>,
 * }} AppShortcutsArgs
 */

/** @param {AppShortcutsArgs} args */
export default function useAppShortcuts({
  audioRef,
  volumeRef,
  searchInputRef,
  closeStageRef,
  selectNav,
  togglePlay,
  nextTrack,
  prevTrack,
  setVolume,
  setMuted,
  setVolHint,
  view,
  overlayOpen,
  closeTopOverlay,
  showShortcuts,
  setShowShortcuts,
  shortcuts,
}) {
  useEffect(() => {
    const keys = /** @type {Record<string, string>} */ ({ ...DEFAULT_SHORTCUTS, ...(shortcuts || {}) })
    /* 桌面专属：按秒快进快退 / 按百分比跳播。直接改 currentTime，useAudioEvents 的 timeupdate 会推进度条，不需要额外通知。 */
    /** @param {number} delta */
    const seekBySeconds = (delta) => {
      const a = audioRef.current
      if (!a || !Number.isFinite(a.duration)) return
      a.currentTime = Math.max(0, Math.min(a.duration, a.currentTime + delta))
    }
    /** @param {number} ratio */
    const seekToRatio = (ratio) => {
      const a = audioRef.current
      if (!a || !Number.isFinite(a.duration)) return
      a.currentTime = Math.max(0, Math.min(a.duration, a.duration * ratio))
    }
    /** @param {KeyboardEvent} e @param {string} id */
    const hit = (e, id) => matchesShortcut(e, keys[id])
    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
      /* 浮层关闭顺序统一交给 useOverlayExclusivity：上层忙碌时不会穿透关掉下层。 */
      if (e.key === 'Escape') {
        if (overlayOpen) {
          closeTopOverlay()
          return
        }
        if (view === 'stage') closeStageRef.current()
        return
      }
      /* 聚焦搜索的语义和浏览器"查找"一致：放在输入框判断之前，在输入框里按也跳回搜索栏。备用键（默认 /）留在输入框判断之后，不能抢走斜杠。 */
      if (hit(e, 'focusSearch')) {
        if (overlayOpen || view === 'stage') return
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }
      const target = /** @type {HTMLElement | null} */ (e.target)
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
      // 控件自己已经处理过这个键（比如 .bar-cover-btn 的空格），不再走全局快捷键，避免"开浮层 + 切播放"双触发
      if (e.defaultPrevented) return
      // 空格：焦点落在按钮上时归按钮自己，不抢播放/暂停
      if (hit(e, 'playPause') && tag === 'BUTTON') return
      /* ---- 桌面专属键位（iOS 上没有，桌面键鼠是主力输入）---- */
      // 浮层打开时，播放键/方向键/静音/快进快退必须让位；焦点在 body 时
      // 这些键原本会穿透到底层播放器。
      const playbackKey = [
        'playPause',
        'next',
        'prev',
        'volumeUp',
        'volumeDown',
        'mute',
        'seekForward',
        'seekBack',
      ].some((id) => hit(e, id))
      if (overlayOpen && playbackKey) return
      // 按住播放/切歌/静音不应快速反复触发；方向键保留 repeat 以便连续快进/调音量。
      if (e.repeat && (hit(e, 'playPause') || hit(e, 'next') || hit(e, 'prev') || hit(e, 'mute'))) return
      // ? 打开 / 关闭这份说明：快捷键必须可发现，否则等于不存在。
      // 已有其他浮层或全屏播放页时不再叠一层（? 只负责关自己）。
      if (hit(e, 'showShortcuts')) {
        e.preventDefault()
        if (showShortcuts) {
          setShowShortcuts(false)
          return
        }
        if (overlayOpen || view === 'stage') return
        setShowShortcuts(true)
        return
      }
      // / 聚焦搜索框（备用键；已被 Ctrl+F 覆盖，但单手更顺）。全屏播放页是遮罩层，同样让位。
      if (hit(e, 'focusSearchAlt')) {
        if (overlayOpen || view === 'stage') return
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }
      // Ctrl/Cmd+, 直达设置（Apple 约定）
      if (hit(e, 'openSettings')) {
        if (overlayOpen || view === 'stage') return
        e.preventDefault()
        selectNav('settings')
        return
      }
      // Shift+←/→ 或 Ctrl+←/→ 快退 / 快进 5 秒：← → 已用于切歌，必须带修饰键区分
      if (hit(e, 'seekForward')) {
        e.preventDefault()
        seekBySeconds(5)
        return
      }
      if (hit(e, 'seekBack')) {
        e.preventDefault()
        seekBySeconds(-5)
        return
      }
      // 1–9 跳到 10%–90%：长曲目一次落位，比连按方向键快
      if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        if (overlayOpen) return
        e.preventDefault()
        seekToRatio(Number(e.key) / 10)
        return
      }
      if (hit(e, 'playPause')) {
        e.preventDefault()
        togglePlay()
      } else if (hit(e, 'next')) {
        e.preventDefault()
        nextTrack()
      } else if (hit(e, 'prev')) {
        e.preventDefault()
        prevTrack()
      } else if (hit(e, 'volumeUp')) {
        e.preventDefault()
        const n = Math.min(1, Math.round((volumeRef.current + 0.05) * 100) / 100)
        volumeRef.current = n
        setVolume(n)
        setMuted(false)
        setVolHint(`音量 ${Math.round(n * 100)}%`)
      } else if (hit(e, 'volumeDown')) {
        e.preventDefault()
        const n = Math.max(0, Math.round((volumeRef.current - 0.05) * 100) / 100)
        volumeRef.current = n
        setVolume(n)
        setVolHint(`音量 ${Math.round(n * 100)}%`)
      } else if (hit(e, 'mute')) {
        e.preventDefault()
        setMuted((/** @type {boolean} */ v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    showShortcuts,
    overlayOpen,
    closeTopOverlay,
    togglePlay,
    nextTrack,
    prevTrack,
    view,
    selectNav,
    closeStageRef,
    audioRef,
    volumeRef,
    searchInputRef,
    setVolume,
    setMuted,
    setVolHint,
    setShowShortcuts,
    shortcuts,
  ])
}
