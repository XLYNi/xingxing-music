import { useCallback, useEffect, useRef } from 'react'

/**
 * @typedef {{
 *   showLogin: boolean,
 *   closeLogin: () => void,
 *   showPlayerSettings: boolean,
 *   closePlayerSettings: () => void,
 *   showShortcuts: boolean,
 *   setShowShortcuts: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   showLyricDialog: boolean,
 *   setShowLyricDialog: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   liveDialog: any,
 *   liveBusy: boolean,
 *   setLiveDialog: import('react').Dispatch<import('react').SetStateAction<any>>,
 *   playlistDialog: any,
 *   setPlaylistDialog: import('react').Dispatch<import('react').SetStateAction<any>>,
 *   addToPlaylistFor: import('../types/models').Track[] | null,
 *   setAddToPlaylistFor: import('react').Dispatch<import('react').SetStateAction<any>>,
 *   ctxMenu: any,
 *   setCtxMenu: import('react').Dispatch<import('react').SetStateAction<any>>,
 * }} OverlayExclusivityArgs
 */

/** @param {OverlayExclusivityArgs} args */
export default function useOverlayExclusivity({
  showLogin,
  closeLogin,
  showPlayerSettings,
  closePlayerSettings,
  showShortcuts,
  setShowShortcuts,
  showLyricDialog,
  setShowLyricDialog,
  liveDialog,
  liveBusy,
  setLiveDialog,
  playlistDialog,
  setPlaylistDialog,
  addToPlaylistFor,
  setAddToPlaylistFor,
  ctxMenu,
  setCtxMenu,
}) {
  // 用 ref 记录上一帧快照，避免 setState 触发本 effect 反复执行。
  const overlaysPrevRef = useRef(/** @type {Record<string, boolean>} */ ({}))
  useEffect(() => {
    const now = {
      login: showLogin,
      settings: showPlayerSettings,
      shortcuts: showShortcuts,
      lyric: showLyricDialog,
      live: !!liveDialog,
      playlist: !!playlistDialog,
      addTo: !!addToPlaylistFor,
      ctx: !!ctxMenu,
    }
    const prev = overlaysPrevRef.current
    const opened = Object.keys(now).filter(
      (/** @type {string} */ k) => /** @type {Record<string, boolean>} */ (now)[k] && !prev[k],
    )
    overlaysPrevRef.current = now
    if (opened.length === 0) return
    const keep = opened[opened.length - 1]
    // 播放条内的音质菜单不在 App 状态里，但它也是浮层。其它浮层一开，用事件通知它关闭，避免设置弹层和音质菜单同时挂在屏幕上。
    try {
      window.dispatchEvent(new Event('xingxing-overlay-open'))
    } catch (_) {}
    // 新建歌单与「加入歌单」是同一会话的两级：打开新建层不能丢弃原曲目载荷，
    // 否则 submitPlaylistDialog 拿不到 addToPlaylistFor，加入流程会中断。
    const keepAddToGroup = keep === 'addTo' || keep === 'playlist'
    if (keep !== 'login' && showLogin) closeLogin()
    if (keep !== 'settings' && showPlayerSettings) closePlayerSettings()
    if (keep !== 'shortcuts' && showShortcuts) setShowShortcuts(false)
    if (keep !== 'lyric' && showLyricDialog) setShowLyricDialog(false)
    if (keep !== 'live' && liveDialog) setLiveDialog(null)
    if (!keepAddToGroup && playlistDialog) setPlaylistDialog(null)
    if (!keepAddToGroup && addToPlaylistFor) setAddToPlaylistFor(null)
    if (keep !== 'ctx' && ctxMenu) setCtxMenu(null)
  }, [
    showLogin,
    showPlayerSettings,
    showShortcuts,
    showLyricDialog,
    liveDialog,
    playlistDialog,
    addToPlaylistFor,
    ctxMenu,
    closePlayerSettings,
    setLiveDialog,
    closeLogin,
    setShowShortcuts,
    setShowLyricDialog,
    setPlaylistDialog,
    setAddToPlaylistFor,
    setCtxMenu,
  ])

  const overlayOpen = !!(
    showLogin ||
    showPlayerSettings ||
    showShortcuts ||
    showLyricDialog ||
    liveDialog ||
    playlistDialog ||
    addToPlaylistFor ||
    ctxMenu
  )

  // Esc 的优先级：右键菜单 > 新建歌单 > 加入歌单 > 动态壁纸（忙碌时不关）> 歌词 > 快捷键 > 播放设置 > 登录。
  // 返回是否真的关掉了一层；上层忙碌时返回 false，由调用方决定不再穿透关闭下层。
  const closeTopOverlay = useCallback(() => {
    if (ctxMenu) {
      setCtxMenu(null)
      return true
    }
    if (playlistDialog) {
      setPlaylistDialog(null)
      return true
    }
    if (addToPlaylistFor) {
      setAddToPlaylistFor(null)
      return true
    }
    if (liveDialog) {
      if (liveBusy) return false
      setLiveDialog(null)
      return true
    }
    if (showLyricDialog) {
      setShowLyricDialog(false)
      return true
    }
    if (showShortcuts) {
      setShowShortcuts(false)
      return true
    }
    if (showPlayerSettings) {
      closePlayerSettings()
      return true
    }
    if (showLogin) {
      closeLogin()
      return true
    }
    return false
  }, [
    ctxMenu,
    playlistDialog,
    addToPlaylistFor,
    liveDialog,
    liveBusy,
    showLyricDialog,
    showShortcuts,
    showPlayerSettings,
    showLogin,
    setCtxMenu,
    setPlaylistDialog,
    setAddToPlaylistFor,
    setLiveDialog,
    setShowLyricDialog,
    setShowShortcuts,
    closePlayerSettings,
    closeLogin,
  ])

  return { overlayOpen, closeTopOverlay }
}
