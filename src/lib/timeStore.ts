/*
 * 播放进度的高频通道。
 *
 * timeupdate 约 4 Hz。若把 currentTime 放进 App 的 state，每 250ms 会让整棵树
 * 重算：14 个页面组件、上百个 prop 与 SourcePage 的 track 派生都会跟着跑。
 * 因此改为模块级订阅，只有需要显示进度的组件（进度条、歌词高亮）订阅它。
 *
 * seek 时也必须 publish：拖动进度条期间 timeupdate 被 seekingRef 挡住，
 * 不主动推送，进度条会停在拖动前的位置。
 */

let current = 0
const subs = new Set<(time: number) => void>()

export const getTime = (): number => current

export function publishTime(value: number): void {
  const t = Number(value) || 0
  if (t === current) return
  current = t
  // 单个订阅者抛错不能中断其余订阅者；先快照，允许回调内退订。
  for (const fn of [...subs]) {
    try {
      fn(t)
    } catch {
      /* 单个订阅者失败不影响其他订阅者 */
    }
  }
}

export function subscribeTime(fn: (time: number) => void): () => void {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}
