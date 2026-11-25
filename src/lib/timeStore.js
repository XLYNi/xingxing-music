/* 播放进度的高频通道（D1）。

   背景：timeupdate 大约 4 Hz。原先它是 App 的 state，每 250 ms 就让整棵树重算一遍——
   14 个页面组件、上百个 prop、SourcePage 的 track 派发全部跟着跑，账号卡甚至会重挂载。

   现在把它从 React 树里摘出来：模块级订阅，只有真正要显示进度的组件（进度条、
   歌词高亮）订阅它。App 本体不再持有 currentTime。

   注意 seek 时也要 publish：拖动进度条期间 timeupdate 被 seekingRef 挡住，
   不主动推的话进度条会停在拖动前的位置。 */

let current = 0
const subs = new Set()

export const getTime = () => current

export function publishTime(v) {
  const t = Number(v) || 0
  if (t === current) return
  current = t
  subs.forEach((fn) => fn(t))
}

export function subscribeTime(fn) {
  subs.add(fn)
  return () => { subs.delete(fn) }
}
