/*
 * 应用级稳定动作：toast 与几个全局弹层的 setter。
 *
 * 这些 setter 都由 useState 提供，引用在整个应用生命周期内不变。
 * 单独成 Context 后，只用到这些动作的页面不必再订阅导航、主题和设置项。
 */
import { useMemo } from 'react'

/**
 * @typedef {Object} AppActionsValueArgs
 * @property {any} setToast
 * @property {any} setPlaylistDialog
 * @property {any} setAddToPlaylistFor
 * @property {any} setShowShortcuts
 */

/** @param {AppActionsValueArgs} args */
export default function useAppActionsValue({
  setToast,
  setPlaylistDialog,
  setAddToPlaylistFor,
  setShowShortcuts,
}) {
  return useMemo(
    () => ({ setToast, setPlaylistDialog, setAddToPlaylistFor, setShowShortcuts }),
    [setToast, setPlaylistDialog, setAddToPlaylistFor, setShowShortcuts],
  )
}
