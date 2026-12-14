/**
 * 非首屏 UI 层的共享懒加载入口。
 *
 * 舞台页和弹层只在用户操作后才出现，代码没必要跟着首屏一起解析。
 * 这里集中保留动态 import 的引用，并在首帧空闲时预取；用户真正打开时
 * 通常已经命中缓存，视觉上不会多出等待。
 */
import { lazy } from 'react'

const loadDialogs = () => import('../components/Dialogs.jsx')
const loadStage = () => import('../pages/StagePage.jsx')
const loadTrackMenu = () => import('../components/TrackContextMenu.jsx')

export const LoginDialog = lazy(() => loadDialogs().then((mod) => ({ default: mod.LoginDialog })))
export const LiveWallDialog = lazy(() => loadDialogs().then((mod) => ({ default: mod.LiveWallDialog })))
export const ShortcutsDialog = lazy(() => loadDialogs().then((mod) => ({ default: mod.ShortcutsDialog })))
export const LyricDialog = lazy(() => loadDialogs().then((mod) => ({ default: mod.LyricDialog })))
export const PlaylistDialog = lazy(() => loadDialogs().then((mod) => ({ default: mod.PlaylistDialog })))
export const AddPlaylistDialog = lazy(() => loadDialogs().then((mod) => ({ default: mod.AddPlaylistDialog })))
export const StagePage = lazy(loadStage)
export const TrackContextMenu = lazy(() => loadTrackMenu().then((mod) => ({ default: mod.default })))

let preloaded = false
function preloadLazyLayers() {
  if (preloaded) return
  preloaded = true
  void Promise.all([loadDialogs(), loadStage(), loadTrackMenu()]).catch(() => {})
}
if (typeof window !== 'undefined') {
  const idle = window.requestIdleCallback
  if (typeof idle === 'function') idle.call(window, preloadLazyLayers, { timeout: 2000 })
  else setTimeout(preloadLazyLayers, 1200)
}
