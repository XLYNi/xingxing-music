/*
 * 应用级稳定动作：toast 与几个全局弹层的 setter。
 *
 * 这些 setter 都由 useState 提供，引用在整个应用生命周期内不变。
 * 单独成 Context 后，只用到这些动作的页面不必再订阅导航、主题和设置项。
 */
import { useMemo } from 'react'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/settings').ToastMessage} ToastMessage */
/** @typedef {{ mode: 'create' | 'rename', id?: string, name?: string } | null} PlaylistDialogState */

/**
 * @typedef {Object} AppActionsValueArgs
 * @property {(toast: ToastMessage) => void} setToast
 * @property {import('react').Dispatch<import('react').SetStateAction<PlaylistDialogState>>} setPlaylistDialog
 * @property {import('react').Dispatch<import('react').SetStateAction<Track[] | null>>} setAddToPlaylistFor
 * @property {import('react').Dispatch<import('react').SetStateAction<boolean>>} setShowShortcuts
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
