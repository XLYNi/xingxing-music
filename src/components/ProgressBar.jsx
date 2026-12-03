import { useSyncExternalStore } from 'react'
import { fmtTime } from '../lib/trackUtils.js'
import { getTime, subscribeTime } from '../lib/timeStore.ts'
import LiquidSlider from '../ui/LiquidSlider.jsx'

/*
 * 播放条上的进度：**唯一**订阅 4 Hz 时间的组件。以前 currentTime 是 App 的 state，每 250 ms 整棵树重算一次；现在只有这一小块重渲染。
 * 滑杆本身自绘（ui/LiquidSlider.jsx）：拇指按住变 1.5× 透镜，轨道与填充走弹簧。
 */
/**
 * @typedef {Object} ProgressBarProps
 * @property {number} duration
 * @property {{ current: boolean }} seekingRef
 * @property {(value: number) => void} onSeek
 */

/** @param {ProgressBarProps} props */
export default function ProgressBar({ duration, seekingRef, onSeek }) {
  const time = useSyncExternalStore(subscribeTime, getTime)
  const max = duration || 0
  // time 可能为负（音频尚未就绪），value 必须夹在 0–max。
  const value = max > 0 ? Math.max(0, Math.min(time, max)) : 0
  return (
    <>
      <span className="time">{fmtTime(time)}</span>
      <LiquidSlider
        className="bar-scrub"
        value={value}
        min={0}
        max={max > 0 ? max : 0}
        step={0.1}
        onChange={onSeek}
        disabled={max <= 0}
        /* 拖到条外松手也要复位 seeking，否则 timeupdate 一直不推、进度永久停更 */
        onPressChange={(down) => {
          seekingRef.current = down
        }}
        ariaLabel="播放进度"
        ariaValueText={`${fmtTime(value)}${max > 0 ? ' / ' + fmtTime(max) : ''}`}
      />
      {/* 总时长未知时显示 --:--，不再与左标签/滑块的三处 0 互相打架 */}
      <span className="time">{max > 0 ? fmtTime(max) : '--:--'}</span>
    </>
  )
}
