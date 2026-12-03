/**
 * 应用外壳的轻量交互：侧栏随内容滚动下压、切页时内容区入场。
 *
 * 两者都直接写 DOM 样式，属于"读当前屏幕值再收敛"的动画，不适合由 React
 * 逐帧驱动。放在独立 hook 里只为把 App 的状态机收窄，不引入新的全局状态。
 */
import { useEffect, useRef, useState } from 'react'

const NAV_LIFT_IDLE_MS = 900
const PAGE_ENTER_MS = 160

/** @param {string} nav */
export default function useAppChrome(nav) {
  const [navLift, setNavLift] = useState(false)
  const navLiftTimer = useRef(/** @type {ReturnType<typeof setTimeout> | 0} */ (0))

  // HIG 的「栏体最小化」在桌面采用弱化版：内容滚动时栏微微下压、亮度收敛，
  // 停稳 0.9s 回弹；不隐藏，否则桌面侧栏会消失到无法使用。
  useEffect(() => {
    const el = document.querySelector('.content')
    if (!el) return
    /** @param {Event} e */
    const onScroll = (e) => {
      const top = /** @type {HTMLElement} */ (e.target).scrollTop || 0
      clearTimeout(navLiftTimer.current)
      if (top > 6) {
        setNavLift(true)
        navLiftTimer.current = setTimeout(() => setNavLift(false), NAV_LIFT_IDLE_MS)
      } else setNavLift(false)
    }
    // scroll 不冒泡：用捕获阶段接住内容区里任意一层滚动容器
    el.addEventListener('scroll', onScroll, true)
    return () => {
      el.removeEventListener('scroll', onScroll, true)
      clearTimeout(navLiftTimer.current)
    }
  }, [])

  const pageContentRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const pageAnim = useRef(/** @type {{ y: number, o: number, raf: number }} */ ({ y: 0, o: 1, raf: 0 }))
  const pageNavPrev = useRef(/** @type {string | null} */ (null))

  /*
   * 内容区切换的入场（M6 弹簧判据里的"可中断 + 同帧响应"）。不用 CSS transition/animation ——
   * 它们抓不住当前屏幕值，连点两次会从头重放；这里用指数收敛：从当前值起算、目标恒为
   * 0/1，任何一次新切换都能就地转向。位移 6px、透明度 .72→1，约 160ms 收敛。
   * 整页不会消失，只是"进来时有来处"。
   */
  useEffect(() => {
    const el = pageContentRef.current
    if (!el) return
    if (pageNavPrev.current === null) {
      pageNavPrev.current = nav
      return
    }
    if (pageNavPrev.current === nav) return
    pageNavPrev.current = nav
    const a = pageAnim.current
    cancelAnimationFrame(a.raf)
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      a.y = 0
      a.o = 1
      el.style.transform = ''
      el.style.opacity = ''
      el.style.willChange = ''
      return
    }
    /* 上一轮已经收敛干净 → 注入起始值；否则沿用当前值继续收敛（就是"可中断"） */
    if (a.y < 0.5 && a.o > 0.99) {
      a.y = 6
      a.o = 0.72
    }
    el.style.willChange = 'transform, opacity'
    /* 固定 160ms 的 easeOutCubic：按"距起点的绝对时间"算进度，而不是逐帧衰减。
       逐帧衰减会被切换那一帧的长 dt 一次吃掉（实测 28ms 就到位，看不出来）。 */
    const startY = a.y
    const startO = a.o
    const t0 = performance.now()
    /** @param {number} now */
    const step = (now) => {
      const p = Math.min(1, (now - t0) / PAGE_ENTER_MS)
      const e = 1 - Math.pow(1 - p, 3)
      a.y = startY * (1 - e)
      a.o = startO + (1 - startO) * e
      if (p >= 1) {
        a.y = 0
        a.o = 1
        el.style.transform = ''
        el.style.opacity = ''
        el.style.willChange = ''
        return
      }
      el.style.transform = `translate3d(0, ${a.y.toFixed(2)}px, 0)`
      el.style.opacity = a.o.toFixed(3)
      a.raf = requestAnimationFrame(step)
    }
    a.raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(a.raf)
  }, [nav])

  return { navLift, pageContentRef }
}
