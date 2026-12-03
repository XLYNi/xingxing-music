import { useEffect, useRef } from 'react'
import { springPair } from './springTokens.js'

/* 唯一真值在 tokens.css：1400 / ζ0.70（原 C=52）。fallback 与原值一致。 */
const PILL = springPair('pill', 1400, 0.7)

/** @typedef {{ x: number, y: number, w: number, h: number }} NavRect */

/*
 * 侧栏的选中胶囊：- 只锚定"当前选中项"（.nav-item.active / .nav-stage.active），点哪项就滑到哪项
 * - 鼠标悬停不再拖着它移动：悬停反馈交给导航项自己的浅色底（见 ui-liquid.css）
 * - 位移用欠阻尼弹簧（ζ≈1，不来回弹），尺寸取目标项矩形；拖动时按纵向速度拉伸，松手回弹
 * - 按下/松开保留果冻感：纵向收横向涨 + 过冲回弹（只作用于点击，不影响滑动）
 */
export default function NavLiquid() {
  const wrapRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const pillRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const faceRef = useRef(/** @type {HTMLDivElement | null} */ (null))

  useEffect(() => {
    const wrap = wrapRef.current
    const pill = pillRef.current
    const face = faceRef.current
    const nav = wrap?.parentElement
    if (!wrap || !pill || !face || !nav) return

    const navRect = () => nav.getBoundingClientRect()
    /* 系统开启「降低动态效果」时不飞弹簧：胶囊直接落位（选中项仍在视觉上跟随，只是没有位移过程）。监听变化，改开关后无需重启应用。 */
    const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
    let reduceMotion = !!(mq && mq.matches)
    /** @param {MediaQueryListEvent} e */
    const onMq = (e) => {
      reduceMotion = e.matches
    }
    mq?.addEventListener?.('change', onMq)
    const activeEl = () =>
      /** @type {HTMLElement | null} */ (nav.querySelector('.nav-stage.active, .nav-item.active'))
    /** @param {HTMLElement} el @returns {NavRect} */
    const rectOf = (el) => {
      const r = el.getBoundingClientRect()
      const n = navRect()
      return { x: r.left - n.left, y: r.top - n.top, w: r.width, h: r.height }
    }

    const cur = { x: 0, y: 0, w: 0, h: 0 }
    const vel = { x: 0, y: 0, w: 0, h: 0 }
    let primed = false

    // 按下：纵向收、横向涨（果冻压缩）；松开：过冲一次再落回。只管点击手感，不掺和滑动
    let pressed = false
    let reboundTimer = 0
    /** @type {HTMLElement | null} */
    let pressEl = null // 本次按下的那一项
    /** @type {NavRect | null} */
    let pressRect = null // 按下项的矩形：按下瞬间就把胶囊的目标改成它，这样按"别的项"也能在原地压出果冻
    let pressClearTimer = 0
    // 长按气泡还能拖：按住"当前选中"的那一项，往上/下拖动时胶囊跟手，松手吸附到最近的一项并选中
    let dragEnabled = false
    let dragging = false
    let dragStartY = 0
    let dragY = 0
    /* 拖动速度采样（px/s）：松手时当胶囊回弹的初速度 */
    let dragPrev = { y: 0, t: 0 }
    let justDragged = false
    /*
     * 0 = 运动/有交互；>0 = 已静止，值是"进入静止的时刻"。平手时 tick 每帧做的只是把同样的数值再写一遍（外加每帧一次几何读取），于是静止后把轮询降到 10Hz；任何事件都会把它清零回到每帧。
     */
    // 松手后如果还没飞到目标，继续压着飞，等落地那一刻再展开——弹动必须落在目标项上，弹在半路会被看成"抖了一下就走了"。落地时间已压到 ~120ms，等这么久不会觉得迟
    let pendingRebound = false
    let reboundFallback = 0

    const playRebound = () => {
      if (!face) return
      pendingRebound = false
      clearTimeout(reboundFallback)
      /*
       * 回弹从「松手那一刻的实际形变」起，不要先跳到固定 squash：拖动时 sy 可能已经到 1.18，固定 0% .78 会先瞬间压扁再弹回去。读 computed matrix 只发生在松手/落位这一帧。
       */
      const tr = getComputedStyle(face).transform
      const m =
        typeof DOMMatrixReadOnly === 'function' && tr && tr !== 'none' ? new DOMMatrixReadOnly(tr) : null
      face.style.setProperty('--pill-rb-sx', (m?.a || 1).toFixed(3))
      face.style.setProperty('--pill-rb-sy', (m?.d || 1).toFixed(3))
      face.classList.remove('is-press')
      face.classList.remove('is-rebound')
      face.classList.remove('is-drag')
      face.style.removeProperty('--pill-sx')
      face.style.removeProperty('--pill-sy')
      face.style.removeProperty('--pill-origin-y')
      void face.offsetWidth
      face.classList.add('is-rebound')
      clearTimeout(reboundTimer)
      reboundTimer = setTimeout(() => {
        face.classList.remove('is-rebound')
        face.style.removeProperty('--pill-rb-sx')
        face.style.removeProperty('--pill-rb-sy')
      }, 650)
    }

    /** @param {PointerEvent} e */
    const onDown = (e) => {
      if (e.button !== 0 || !face) return
      const target = /** @type {HTMLElement | null} */ (e.target)
      const item = /** @type {HTMLElement | null} */ (target?.closest?.('.nav-item, .nav-stage') || null)
      if (!item) return
      pressEl = item
      pressRect = rectOf(item)
      clearTimeout(pressClearTimer)
      pressed = true
      pendingRebound = false
      wake()
      clearTimeout(reboundFallback)
      dragEnabled = item.classList.contains('active')
      dragStartY = e.clientY
      face.classList.add('is-press')
      face.classList.remove('is-rebound')
    }
    /* 镜面高光跟指针：只写两个 CSS 变量，不新加元素、不加第二层玻璃。指针离开胶囊就回中心，避免高光停在旧位置。 */
    /** @param {PointerEvent} e */
    const updateFaceLight = (e) => {
      if (!face) return
      const r = face.getBoundingClientRect()
      const x = e.clientX - r.left
      const y = e.clientY - r.top
      if (x < 0 || y < 0 || x > r.width || y > r.height) {
        face.style.setProperty('--pill-hx', '50%')
        face.style.setProperty('--pill-hy', '50%')
        return
      }
      face.style.setProperty('--pill-hx', ((x / r.width) * 100).toFixed(1) + '%')
      face.style.setProperty('--pill-hy', ((y / r.height) * 100).toFixed(1) + '%')
    }
    const resetFaceLight = () => {
      if (!face) return
      face.style.setProperty('--pill-hx', '50%')
      face.style.setProperty('--pill-hy', '50%')
    }
    /*
     * 侧栏整块玻璃的面光：同一张背景上的第二组高光变量，不是第二层玻璃。默认不亮；只有指针真的落在侧栏矩形内时才加 .is-face-lit，离开即熄。坐标做 24px 内缩，亮斑不压到 1.5px 的
     * .glass-rim 上。
     */
    /** @param {PointerEvent} e */
    const updateNavLight = (e) => {
      const r = nav.getBoundingClientRect()
      const x = e.clientX - r.left
      const y = e.clientY - r.top
      const inside = x >= 0 && y >= 0 && x <= r.width && y <= r.height
      nav.classList.toggle('is-face-lit', inside)
      if (!inside) {
        nav.style.setProperty('--side-hx', '50%')
        nav.style.setProperty('--side-hy', '0%')
        return
      }
      const pad = 24
      const lx = Math.min(Math.max(x, pad), Math.max(pad, r.width - pad))
      const ly = Math.min(Math.max(y, pad), Math.max(pad, r.height - pad))
      nav.style.setProperty('--side-hx', lx.toFixed(1) + 'px')
      nav.style.setProperty('--side-hy', ly.toFixed(1) + 'px')
    }
    const resetNavLight = () => {
      nav.classList.remove('is-face-lit')
      nav.style.setProperty('--side-hx', '50%')
      nav.style.setProperty('--side-hy', '0%')
    }
    /** @param {PointerEvent} e */
    const onMove = (e) => {
      /*
       * 播放页浮层在上：底下的侧栏已经不可交互，窗口级 pointermove 还会继续把
       * 面光写到浮层透出的侧栏边缘上。浮层存在时只归位，不再追指针。
       */
      if (document.querySelector('.stage-sheet')) {
        resetFaceLight()
        resetNavLight()
        return
      }
      updateFaceLight(e)
      updateNavLight(e)
      if (!pressed || !dragEnabled) return
      if (!dragging) {
        if (Math.abs(e.clientY - dragStartY) < 5) return
        dragging = true
        face.classList.remove('is-press')
        face.classList.add('is-drag')
        nav.classList.add('is-pill-drag')
        vel.x = 0
        vel.y = 0
        vel.w = 0
        vel.h = 0
        dragPrev = { y: dragY, t: 0 }
      }
      const n = navRect()
      const h = pressRect ? pressRect.h : 36
      const prevY = dragY
      const now = performance.now()
      dragY = Math.max(0, Math.min(e.clientY - n.top - h / 2, nav.clientHeight - h))
      /*
       * 只记速度、不用它驱动位置：拖动期间胶囊仍然严格跟手（位移由 tick 的
       * dragging 分支直接写）。速度只留给松手那一下。
       */
      if (dragPrev.t) {
        vel.y = ((dragY - prevY) / Math.max(now - dragPrev.t, 1)) * 1000
      }
      /*
       * 拖动时顺着方向拉长。侧栏是纵向堆叠，所以把横向的"顺方向"换成纵向：
       * 往下拖时以顶边为根把高度拉长，往上拖时以底边为根。速度只决定拉伸量，
       * 不参与位置计算，位置仍然严格跟手。
       */
      const speed = Math.min(1, Math.abs(vel.y) / 900)
      /* 拖动期间无论快慢都先给 9% 的固定拉长，再叠最多 13% 的速度量：否则人手正常速度只有 300–500px/s，按纯速度算几乎看不出来。 */
      const stretch = 0.09 + 0.13 * speed
      face.style.setProperty('--pill-sy', (0.96 + stretch).toFixed(3))
      face.style.setProperty('--pill-sx', (1.02 - stretch * 0.3).toFixed(3))
      face.style.setProperty('--pill-origin-y', dragY >= prevY ? '0%' : '100%')
      dragPrev = { y: dragY, t: now }
    }
    const onUp = () => {
      if (!pressed || !face) return
      pressed = false
      const wasDrag = dragging && dragEnabled
      dragging = false
      dragEnabled = false
      nav.classList.remove('is-pill-drag')

      if (wasDrag) {
        // 松手吸附：按中心点取最近的一项
        const items = /** @type {HTMLElement[]} */ ([...nav.querySelectorAll('.nav-item, .nav-stage')])
        const h = pressRect ? pressRect.h : 36
        const mid = dragY + h / 2
        let best = null
        let bestD = Infinity
        for (const it of items) {
          const r = rectOf(it)
          const d = Math.abs(r.y + r.h / 2 - mid)
          if (d < bestD) {
            bestD = d
            best = it
          }
        }
        if (best) {
          pressEl = best
          pressRect = rectOf(best)
          clearTimeout(pressClearTimer)
          pressClearTimer = setTimeout(() => {
            pressEl = null
            pressRect = null
          }, 600)
          if (!best.classList.contains('active')) best.click()
        }
        /*
         * 松手速度传下去：胶囊顺着甩的方向冲过头再咬住目标。
         * x/w/h 是尺寸向的，拖动不产生尺寸速度，清零；只给 y 一个上限，
         * 别让它甩出侧栏。
         */
        vel.x = 0
        vel.w = 0
        vel.h = 0
        vel.y = Math.max(-900, Math.min(900, vel.y))
        playRebound()
        // 松开后浏览器仍会补一个 click，落在拖动前那一项上，必须吞掉，
        // 否则会把选中项拽回去。
        justDragged = true
        setTimeout(() => {
          justDragged = false
        }, 400)
        return
      }

      // 非拖动：压着飞，等落地的帧再展开。600ms 兜底，防极端情况卡在压缩态
      pendingRebound = true
      clearTimeout(reboundFallback)
      reboundFallback = setTimeout(playRebound, 600)
      // 松手后 active 要等 React 更新才切过去，这段时间继续停在按下项上，避免胶囊往回滑一下
      clearTimeout(pressClearTimer)
      pressClearTimer = setTimeout(() => {
        pressEl = null
        pressRect = null
      }, 600)
    }
    /** @param {MouseEvent} e */
    const onClickCapture = (e) => {
      if (!justDragged) return
      // 只吞拖动松开后的那一次 click；用户紧接着点别的导航项不能被 400ms 计时连坐
      justDragged = false
      e.stopPropagation()
      e.preventDefault()
    }
    nav.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    nav.addEventListener('click', onClickCapture, true)
    nav.addEventListener(
      'pointerleave',
      () => {
        resetFaceLight()
        resetNavLight()
      },
      { passive: true },
    )
    // 侧栏滚动会移动选中项，胶囊必须立刻跟上（不能让 10Hz 的静止节流拖住）
    const onScroll = () => {
      wake()
    }
    nav.addEventListener('scroll', onScroll, { passive: true })

    let raf = 0
    let running = false
    let last = performance.now()
    /* 收敛即停：落位后停止常驻 rAF，只在影响几何或选中项的事件上 wake 重跑。 */
    const start = () => {
      if (running) return
      running = true
      last = performance.now()
      raf = requestAnimationFrame(tick)
    }
    const stop = () => {
      running = false
      cancelAnimationFrame(raf)
      raf = 0
    }
    const wake = () => {
      start()
    }
    /** @param {number} now */
    const tick = (now) => {
      if (!running) return
      if (document.hidden) {
        stop()
        return
      }
      const dt = Math.min(48, now - last)
      last = now

      const el = activeEl()
      /*
       * 打开「正在播放」浮层后 view 变成 'stage'，侧栏没有任何 active 项。
       * 此时胶囊应停在上次落住的位置（随后被面膜盖住），不能直接归零，
       * 否则看起来像点封面后侧栏气泡消失。只有没有浮层且没有选中项
       * （例如侧栏收起）时才隐藏。
       */
      if (!el && !document.querySelector('.stage-sheet')) {
        pill.style.opacity = '0'
        stop()
        return
      }
      // 拖动中：胶囊直接跟手，不走弹簧
      if (dragging && pressRect) {
        cur.x = pressRect.x
        cur.y = dragY
        cur.w = pressRect.w
        cur.h = pressRect.h
        pill.style.opacity = '1'
        pill.style.width = cur.w.toFixed(2) + 'px'
        pill.style.height = cur.h.toFixed(2) + 'px'
        pill.style.transform = `translate3d(${cur.x.toFixed(2)}px, ${cur.y.toFixed(2)}px, 0)`
        raf = requestAnimationFrame(tick)
        return
      }
      // active 切到按下项后就不用再顶着了（按住/拖动期间必须保留，否则跟手时拿不到矩形）
      if (!pressed && !dragging && pressEl && el === pressEl) {
        pressEl = null
        pressRect = null
      }
      // 没有选中项（浮层打开中）时目标就是当前位置，胶囊不动也不消失
      const t = pressRect || (el ? rectOf(el) : { ...cur })

      if (!primed || reduceMotion) {
        cur.x = t.x
        cur.y = t.y
        cur.w = t.w
        cur.h = t.h
        vel.x = 0
        vel.y = 0
        vel.w = 0
        vel.h = 0
        primed = true
      }

      // 定步长子步进：帧率低也不会炸。k/ζ 取自 tokens（1400 / 0.70），213px 行程
      // ~120ms 落位，带一点点过冲，落地有咬合感。
      const steps = Math.max(1, Math.ceil(dt / 8))
      const hs = dt / steps / 1000
      const K = PILL.stiffness,
        C = PILL.damping
      for (let i = 0; i < steps; i++) {
        vel.x += ((t.x - cur.x) * K - vel.x * C) * hs
        vel.y += ((t.y - cur.y) * K - vel.y * C) * hs
        vel.w += ((t.w - cur.w) * K - vel.w * C) * hs
        vel.h += ((t.h - cur.h) * K - vel.h * C) * hs
        cur.x += vel.x * hs
        cur.y += vel.y * hs
        cur.w += vel.w * hs
        cur.h += vel.h * hs
      }

      // 落地判定：位置基本咬住了就从压缩展开，弹动落在目标项身上
      if (pendingRebound && Math.abs(cur.y - t.y) <= 14) {
        playRebound()
      }

      pill.style.opacity = '1'
      pill.style.width = cur.w.toFixed(2) + 'px'
      pill.style.height = cur.h.toFixed(2) + 'px'
      pill.style.transform = `translate3d(${cur.x.toFixed(2)}px, ${cur.y.toFixed(2)}px, 0)`

      // 咬住目标、无拖拽/回弹/按压 → 收敛，停掉 rAF；下次事件再唤醒
      const still =
        !dragging &&
        !pendingRebound &&
        !pressRect &&
        !pressed &&
        Math.abs(cur.x - t.x) < 0.6 &&
        Math.abs(cur.y - t.y) < 0.6 &&
        Math.abs(cur.w - t.w) < 0.6 &&
        Math.abs(cur.h - t.h) < 0.6 &&
        Math.abs(vel.x) < 1 &&
        Math.abs(vel.y) < 1 &&
        Math.abs(vel.w) < 1 &&
        Math.abs(vel.h) < 1
      if (still) {
        stop()
        return
      }
      raf = requestAnimationFrame(tick)
    }
    start()

    /* 选中项 class、侧栏尺寸、窗口缩放都不会触发上面的指针事件，单独观察；只监听 class 属性，避免 tick 写 style 时反过来把自己唤醒。 */
    const mo = typeof MutationObserver === 'function' ? new MutationObserver(() => wake()) : null
    mo?.observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true })
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => wake()) : null
    ro?.observe(nav)
    const onVisibility = () => {
      if (!document.hidden) wake()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('resize', wake)

    return () => {
      stop()
      mo?.disconnect()
      ro?.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('resize', wake)
      clearTimeout(reboundTimer)
      clearTimeout(reboundFallback)
      clearTimeout(pressClearTimer)
      mq?.removeEventListener?.('change', onMq)
      nav.removeEventListener('pointerdown', onDown)
      nav.removeEventListener('click', onClickCapture, true)
      nav.removeEventListener('pointerleave', resetFaceLight)
      nav.removeEventListener('scroll', onScroll)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  return (
    <div className="nav-liquid" ref={wrapRef} aria-hidden="true">
      <div className="nav-pill" ref={pillRef}>
        <div className="nav-pill-face" ref={faceRef} />
      </div>
    </div>
  )
}
