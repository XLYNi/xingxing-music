/*
 * 滚轮平滑 + 惯性（批 6.5）
 * 为什么做：Windows 鼠标滚轮是"一格一跳"——实测单格滚轮后 scrollTop 在一帧内
 * 就从 0 变成 120，中间没有任何过渡帧。iOS / macOS 的顺滑来自动量，桌面端没有。这里只补"位移曲线"，不碰渲染、不碰滚动容器本身。两条红线：1) 只接管鼠标滚轮：整数、绝对值够大的 delta。
 * 触摸板给的是小数、高频的小 delta，原样放行，否则会和系统自带的平滑打架（等于叠了两套缓动）。2) 降低动态（prefers-reduced-motion）时完全不接管，原生直接跳。实现：累积目标位置 →
 * 每帧向目标逼近 22%，一格约 200ms 到位；连滚时目标持续前移，视觉上就是"追着走"的惯性，松手后自然减速收尾。目标位置始终 clamp 在 [0, maxScroll]，不会越界回弹。
 */

const FRICTION = 0.22 // 每帧逼近比例
const SNAP = 1.5 // 差值小于此直接吸附（要大于 DPR 的量化步进，否则永远差最后 1px）
const MIN_WHEEL = 40 // 小于此的整数 delta 视作精确设备（触摸板/触控笔），放行
const MAX_WHEEL = 900 // 大于此多半是程序化滚动或特殊设备，放行
const EXTERNAL = 3 // 外部把位置挪了超过这个距离，判定为"不是我们在滚"

/** @typedef {{ target: number, lastWritten: number, raf: number, settling: boolean }} WheelState */

/** @type {WeakMap<HTMLElement, WheelState>} */
const trackers = new WeakMap()
let installed = false

/** @param {HTMLElement} el */
function maxScrollOf(el) {
  return Math.max(0, el.scrollHeight - el.clientHeight)
}

/** @param {EventTarget | null} target @returns {HTMLElement | null} */
function findScroller(target) {
  let node = target instanceof Element ? target : null
  while (node && node !== document.body && node !== document.documentElement) {
    const cs = getComputedStyle(node)
    const oy = cs.overflowY
    if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight - node.clientHeight > 2)
      return /** @type {HTMLElement} */ (node)
    node = node.parentElement
  }
  return null
}

/** @param {HTMLElement} el @param {WheelState} st */
function stop(el, st) {
  if (st.raf) {
    cancelAnimationFrame(st.raf)
    st.raf = 0
  }
  st.settling = false
}

/** @param {HTMLElement} el */
function run(el) {
  const st = trackers.get(el)
  if (!st || st.raf) return
  const step = () => {
    const cur = el.scrollTop
    const diff = st.target - cur
    if (Math.abs(diff) <= SNAP) {
      if (diff !== 0) {
        el.scrollTop = st.target
        st.lastWritten = st.target
      }
      st.raf = 0
      st.settling = false
      return
    }
    el.scrollTop = cur + diff * FRICTION
    st.lastWritten = el.scrollTop
    // 写不进（被量化到同一位置或被别处改回）：直接落到目标收工，绝不空转 rAF
    if (el.scrollTop === cur) {
      el.scrollTop = st.target
      st.raf = 0
      st.settling = false
      return
    }
    st.raf = requestAnimationFrame(step)
  }
  st.raf = requestAnimationFrame(step)
}

/** @param {HTMLElement} el */
function trackerOf(el) {
  let st = trackers.get(el)
  if (!st) {
    st = { target: el.scrollTop, lastWritten: el.scrollTop, raf: 0, settling: false }
    trackers.set(el, st)
    const tracked = st
    // 有人在动画之外挪动了位置（拖滚动条、代码重置、触摸板接管）：立刻让位，否则残余的逼近循环会把用户刚拖到的位置又推回去
    el.addEventListener(
      'scroll',
      () => {
        if (!tracked.settling) return
        if (Math.abs(el.scrollTop - tracked.lastWritten) > EXTERNAL) {
          stop(el, tracked)
          tracked.target = el.scrollTop
        }
      },
      { passive: true },
    )
  }
  return /** @type {WheelState} */ (st)
}

/** @param {WheelEvent} e */
function onWheel(e) {
  // 修饰键场景交给系统：Ctrl 缩放、Shift 横滚、Alt/Meta 系统手势
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
  const dy = e.deltaY
  if (!dy) return
  if (!Number.isInteger(dy) || Math.abs(dy) < MIN_WHEEL || Math.abs(dy) > MAX_WHEEL) return
  const el = findScroller(e.target)
  if (!el) return
  const max = maxScrollOf(el)
  if (max <= 0) return

  const st = trackerOf(el)
  // 没有动画在跑，说明上次滚动已落地（或用户刚拖过滚动条）：以真实位置为准重新起算，否则会从旧目标处"跳"回来
  if (!st.settling) st.target = el.scrollTop
  const next = Math.min(max, Math.max(0, st.target + dy))
  // 到顶/到底后不再吞掉滚轮，交给父级滚动容器或页面，避免嵌套列表把滚动锁死。
  if (next === st.target && ((dy < 0 && st.target <= 0) || (dy > 0 && st.target >= max))) return
  st.target = next
  st.settling = true
  e.preventDefault()
  run(el)
}

export function installWheelSmooth() {
  if (installed) return
  installed = true
  const reduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
  // passive:false —— 只有显式声明才能 preventDefault 掉原生那一跳
  /** @param {WheelEvent} e */
  const onWheelSmooth = (e) => {
    if (reduced && reduced.matches) return
    onWheel(e)
  }
  window.addEventListener('wheel', onWheelSmooth, { passive: false })
  // 返回卸载，HMR/测试环境可重复安装而不叠监听
  return () => {
    window.removeEventListener('wheel', onWheelSmooth, false)
    installed = false
  }
}
