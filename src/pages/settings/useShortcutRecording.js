/**
 * 快捷键录制
 *
 * 点键位后进入录制态；下一次 keydown 归一成组合键，Esc 取消。
 * 单键不允许作为全局快捷键；与已有动作冲突时保留录制态并提示。
 */
import { useEffect, useState } from 'react'
import { SHORTCUT_ITEMS, shortcutFromEvent, shortcutLabel } from '../../lib/shortcutKeys.js'

/**
 * @typedef {Object} ShortcutRecordingArgs
 * @property {Record<string, string>} shortcutsPrefs
 * @property {(next: Record<string, string>) => void} changeShortcuts
 * @property {(toast: { text: string }) => void} setToast
 */

/** @param {ShortcutRecordingArgs} args */
export default function useShortcutRecording({ shortcutsPrefs, changeShortcuts, setToast }) {
  const [recordingShortcut, setRecordingShortcut] = useState('')

  useEffect(() => {
    if (!recordingShortcut) return undefined
    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      if (e.key === 'Escape') {
        setRecordingShortcut('')
        return
      }
      const combo = shortcutFromEvent(e)
      if (!combo) {
        setToast({ text: '这个键不能单独作快捷键；请加 Ctrl / Alt / Shift，或换一个功能键' })
        return
      }
      const conflict = SHORTCUT_ITEMS.find(
        (item) => item.id !== recordingShortcut && shortcutsPrefs[item.id] === combo,
      )
      if (conflict) {
        setToast({ text: `${shortcutLabel(combo)} 已用于「${conflict.label}」` })
        return
      }
      changeShortcuts({ ...shortcutsPrefs, [recordingShortcut]: combo })
      setRecordingShortcut('')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recordingShortcut, shortcutsPrefs, changeShortcuts, setToast])

  return { recordingShortcut, setRecordingShortcut }
}
