/*
 * 音量拖动预览
 *
 * 拖动时先在本组件内预览并直接改 audio.volume，松手/停止输入才提交到 App 状态，
 * 避免整棵 App 每帧重渲染。按住滑杆超过 180ms 不提前提交，否则会在用户还没松手时解除静音。
 */
import { useEffect, useRef, useState } from 'react'

/** @param {{ volume: number, muted: boolean, setVolume: (v: number) => void, setMuted: (v: boolean) => void, onVolumePreview?: (v: number) => void }} args */
export default function useVolumePreview({ volume, muted, setVolume, setMuted, onVolumePreview }) {
  const [volPreview, setVolPreview] = useState(/** @type {number | null} */ (null))
  const volPreviewRef = useRef(/** @type {number | null} */ (null))
  const volPressingRef = useRef(false)
  const volCommitTimer = useRef(0)
  /** @param {number | null} v */
  const commitVolume = (v) => {
    if (v == null) return
    // 入口处一次性夹紧，后续不再靠 effect 二次 setState 修正。
    const nv = Math.max(0, Math.min(1, Number(v) || 0))
    volPreviewRef.current = null
    setVolPreview(null)
    setVolume(nv)
    // 拖到 0 仍应保持静音；只有真正有音量才解除静音。
    if (nv > 0) setMuted(false)
  }
  /** @param {number} v */
  const changeVolume = (v) => {
    const nv = Math.max(0, Math.min(1, Number(v) || 0))
    volPreviewRef.current = nv
    setVolPreview(nv)
    onVolumePreview?.(nv)
    clearTimeout(volCommitTimer.current)
    // 按住滑杆超过 180ms 不能提前提交：那会在用户还没松手时解除静音/写状态。
    if (!volPressingRef.current) {
      volCommitTimer.current = setTimeout(() => commitVolume(volPreviewRef.current), 180)
    }
  }
  useEffect(
    () => () => {
      // 卸载/关窗只清定时器；此时再 setVolume/setMuted 属于“卸载后更新父状态”，
      // 最后一次拖动在 pointerup/change 已提交，未提交的预览值直接丢弃。
      clearTimeout(volCommitTimer.current)
    },
    [],
  )
  const shownVolume = volPreview ?? (muted ? 0 : volume)
  return { shownVolume, changeVolume, commitVolume, volPressingRef, volPreviewRef, volCommitTimer }
}
