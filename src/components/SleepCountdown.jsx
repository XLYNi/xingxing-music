import { useEffect, useState } from 'react'

/*
 * 睡眠定时倒计时只在这个小组件里每秒刷新。以前 sleepLeft 是 App 的 state，定时开启期间整个应用 1Hz 重渲染；现在 App 只持有 sleepEndRef，弹层打开时才由这里读时间戳。
 */
/** @param {number} end */
const remaining = (end) => Math.max(0, Math.ceil((end - Date.now()) / 1000))

/** @param {{ sleepEndRef?: import('react').RefObject<number>, sleepMinutes: number }} props */
export default function SleepCountdown({ sleepEndRef, sleepMinutes }) {
  const [left, setLeft] = useState(() =>
    remaining(sleepEndRef?.current || Date.now() + sleepMinutes * 60 * 1000),
  )

  useEffect(() => {
    const tick = () => setLeft(remaining(sleepEndRef?.current || Date.now() + sleepMinutes * 60 * 1000))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [sleepEndRef, sleepMinutes])

  if (left <= 0) return null
  const h = Math.floor(left / 3600)
  const m = Math.floor((left % 3600) / 60)
  const s = left % 60
  // 每秒变化的倒计时对读屏是噪音：只做视觉提示，不进入无障碍树。
  return (
    <span className="ps-hint" aria-hidden="true">
      剩余{' '}
      {h > 0
        ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
        : `${m}:${String(s).padStart(2, '0')}`}
    </span>
  )
}
