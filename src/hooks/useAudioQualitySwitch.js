/*
 * 音质设置落盘 + 当前曲目重载 + 失败回滚。
 *
 * 设置页切档位时，若当前曲正好来自同一声源，就按新档位重新取流；
 * 保存失败或当前曲无法按新档位取流时，必须回滚设置，避免控制栏显示
 * FLAC、实际仍在播 320k。
 */
import { useCallback } from 'react'
import { normalizeAudioQuality } from '../lib/audioQuality.ts'

/**
 * @typedef {Object} AudioQualitySwitchArgs
 * @property {import('react').MutableRefObject<import('../lib/audioQuality.ts').AudioQualityBySource>} audioQualityRef
 * @property {(source: string, value: string) => Promise<import('../types/settings').SettingsSaveResult | void>} changeAudioQuality
 * @property {import('../types/models').Track | null} current
 * @property {(nextQuality: import('../lib/audioQuality.ts').AudioQualityBySource) => Promise<boolean>} reloadCurrent
 * @property {(toast: import('../types/settings').ToastMessage) => void} setToast
 */

/** @param {AudioQualitySwitchArgs} args */
export default function useAudioQualitySwitch({
  audioQualityRef,
  changeAudioQuality,
  current,
  reloadCurrent,
  setToast,
}) {
  return useCallback(
    async (/** @type {string} */ source, /** @type {string} */ value) => {
      const qualityMap = /** @type {Record<string, string>} */ (audioQualityRef.current)
      if (qualityMap?.[source] === value) return
      const previousValue = qualityMap?.[source]
      const saved = await changeAudioQuality(source, value)
      // 保存失败时不要继续重载并提示“已切换”：用户会以为新档位已生效。
      if (saved && saved.ok === false) return
      const next = normalizeAudioQuality({ ...audioQualityRef.current, [source]: value })
      if (current?.source === source) {
        const ok = await reloadCurrent(next)
        if (!ok) {
          await changeAudioQuality(source, previousValue || '')
          setToast({ text: '当前歌曲无法切换到该音质，已保留原档位' })
          return
        }
        setToast({ text: '音质已切换，正在重载当前歌曲' })
      } else {
        setToast({ text: '音质设置已保存' })
      }
    },
    [audioQualityRef, changeAudioQuality, current?.source, reloadCurrent, setToast],
  )
}
