import { useEffect, useRef } from 'react'
import { springPair } from './springTokens.js'

/* 唯一真值在 tokens.css：1400 / ζ0.70（原 C=52）。fallback 与原值一致。 */
const PILL = springPair('pill', 1400, 0.70)

/* 侧栏的选中胶囊：
   - 只锚定"当前选中项"（.nav-item.active / .nav-stage.active），点哪项就滑到哪项
   - 鼠标悬停不再拖着它移动：悬停反馈交给导航项自己的浅色底（见 ui-liquid.css）
   - 位移用欠阻尼弹簧（ζ≈1，不来回弹），尺寸直接取目标项矩形，不跟手、不随速度拉伸
   - 按下/松开保留果冻感：纵向收横向涨 + 过冲回弹（只作用于点击，不影响滑动） */
export default function NavLiquid() {
  const wrapRef = useRef(null)
  const pillRef = useRef(null)
  const faceRef = useRef(null)

  useEffect(() => {
    const wrap = wrapRef.current
    const pill = pillRef.current
    const face = faceRef.current
    const nav = wrap?.parentElement
    if (!wrap || !pill || !nav) return

    const navRect = () => nav.getBoundingClientRect()
    /* 系统开启「降低动态效果」时不飞弹簧：胶囊直接落位（选中项仍在视觉上跟随，
       只是没有位移过程）。监听变化，改开关后无需重启应用。 */
    const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
    let reduceMotion = !!(mq && mq.matches)
    const onMq = (e) => { reduceMotion = e.matches }
    mq?.addEventListener?.('change', onMq)
    const activeEl = () => nav.querySelector('.nav-stage.active, .nav-item.active')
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
    let pressEl = null      // 本次按下的那一项
    let pressRect = null    // 按下项的矩形：按下瞬间就把胶囊的目标改成它，这样按"别的项"也能在原地压出果冻
    let pressClearTimer = 0
    // 长按气泡还能拖：按住"当前选中"的那一项，往上/下拖动时胶囊跟手，松手吸附到最近的一项并选中
    let dragEnabled = false
    let dragging = false
    let dragStartY = 0
    let dragY = 0
    /* 拖动速度采样（px/s）：松手时当胶囊回弹的初速度 */
    let dragPrev = { y: 0, t: 0 }
    let justDragged = false
    /* 0 = 运动/有交互；>0 = 已静止，值是"进入静止的时刻"。
       平手时 tick 每帧做的只是把同样的数值再写一遍（外加每帧一次几何读取），
       于是静止后把轮询降到 10Hz；任何事件都会把它清零回到每帧。 */
    let quiet = 0
    // 松手后如果还没飞到目标，继续压着飞，等落地那一刻再展开——弹动必须落在目标项上，
    // 弹在半路会被看成"抖了一下就走了"。落地时间已压到 ~120ms，等这么久不会觉得迟
    let pendingRebound = false
    let reboundFallback = 0

    const playRebound = () => {
      if (!face) return
      pendingRebound = false
      clearTimeout(reboundFallback)
      face.classList.remove('is-press')
      face.classList.remove('is-rebound')
      void face.offsetWidth
      face.classList.add('is-rebound')
      clearTimeout(reboundTimer)
      reboundTimer = setTimeout(() => face.classList.remove('is-rebound'), 650)
    }

    const onDown = (e) => {
      if (e.button !== 0 || !face) return
      const item = e.target?.closest?.('.nav-item, .nav-stage')
      if (!item) return
      pressEl = item
      pressRect = rectOf(item)
      clearTimeout(pressClearTimer)
      pressed = true
      pendingRebound = false
      quiet = 0
      clearTimeout(reboundFallback)
      dragEnabled = item.classList.contains('active')
      dragStartY = e.clientY
      face.classList.add('is-press')
      face.classList.remove('is-rebound')
    }
    const onMove = (e) => {
      if (!pressed || !dragEnabled) return
      if (!dragging) {
        if (Math.abs(e.clientY - dragStartY) < 5) return
        dragging = true
        face.classList.remove('is-press')
        face.classList.add('is-drag')
        nav.classList.add('is-pill-drag')
        vel.x = 0; vel.y = 0; vel.w = 0; vel.h = 0
        dragPrev = { y: dragY, t: 0 }
      }
      const n = navRect()
      const h = pressRect ? pressRect.h : 36
      const prevY = dragY
      const now = performance.now()
      dragY = Math.max(0, Math.min(e.clientY - n.top - h / 2, nav.clientHeight - h))
      /* 只记速度、不用它驱动位置：拖动期间胶囊仍然严格跟手（跟手的位移由 tick 的
         dragging 分支直接写）。速度留给松手那一下 —— V1「初始速度由松手速度决定」。 */
      if (dragPrev.t) {
        vel.y = ((dragY - prevY) / Math.max(now - dragPrev.t, 1)) * 1000
      }
      dragPrev = { y: dragY, t: now }
    }
    const onUp = () => {
      if (!pressed || !face) return
      pressed = false
      const wasDrag = dragging && dragEnabled
      dragging = false
      dragEnabled = false
      face.classList.remove('is-drag')
      nav.classList.remove('is-pill-drag')

      if (wasDrag) {
        // 松手吸附：按中心点取最近的一项
        const items = [...nav.querySelectorAll('.nav-item, .nav-stage')]
        const h = pressRect ? pressRect.h : 36
        const mid = dragY + h / 2
        let best = null
        let bestD = Infinity
        for (const it of items) {
          const r = rectOf(it)
          const d = Math.abs(r.y + r.h / 2 - mid)
          if (d < bestD) { bestD = d; best = it }
        }
        if (best) {
          pressEl = best
          pressRect = rectOf(best)
          clearTimeout(pressClearTimer)
          pressClearTimer = setTimeout(() => { pressEl = null; pressRect = null }, 600)
          if (!best.classList.contains('active')) best.click()
        }
        /* 松手速度传下去：胶囊顺着甩的方向冲过头再咬住目标（V1「初始速度由
           松手速度决定」）。x/w/h 是尺寸向的，拖动不产生尺寸速度，清零；
           只给 y 一个上限，别让它甩出侧栏。 */
        vel.x = 0; vel.w = 0; vel.h = 0
        vel.y = Math.max(-900, Math.min(900, vel.y))
        playRebound()
        // 松开后浏览器还会补一个 click，落在原来那一项上，必须吞掉，否则会把选中拽回去
        justDragged = true
        setTimeout(() => { justDragged = false }, 400)
        return
      }

      // 非拖动：压着飞，等落地的帧再展开。600ms 兜底，防极端情况卡在压缩态
      pendingRebound = true
      clearTimeout(reboundFallback)
      reboundFallback = setTimeout(playRebound, 600)
      // 松手后 active 要等 React 更新才切过去，这段时间继续停在按下项上，避免胶囊往回滑一下
      clearTimeout(pressClearTimer)
      pressClearTimer = setTimeout(() => { pressEl = null; pressRect = null }, 600)
    }
    const onClickCapture = (e) => {
      if (!justDragged) return
      e.stopPropagation()
      e.preventDefault()
    }
    nav.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    nav.addEventListener('click', onClickCapture, true)
    // 侧栏滚动会移动选中项，胶囊必须立刻跟上（不能让 10Hz 的静止节流拖住）
    const onScroll = () => { quiet = 0 }
    nav.addEventListener('scroll', onScroll, { passive: true })

    let raf = 0
    let last = performance.now()
    const tick = (now) => {
      raf = requestAnimationFrame(tick)
      if (document.hidden) return
      /* 静止时节流到 10Hz。会打破静止的只有"浮层开关、选中项变化、侧栏滚动、
         按压拖动"这几类事件，它们都在下面的处理器里把 quiet 清零；100ms 的
         检测间隔对肉眼不可见，换来的是 rAF 里的几何读取与弹簧积分降到 1/6。 */
      if (quiet && now - quiet < 100) return
      const dt = Math.min(48, now - last)
      last = now

      const el = activeEl()
      /* 打开「正在播放」浮层后 view 变成 'stage'，侧栏里没有任何一项带 active，
         原来这里直接把胶囊 opacity 归零 —— 看到的就是"点封面，侧栏的气泡消失"。
         浮层打开期间让胶囊停在它上一次落住的位置（那块本来就要被面膜盖住），
         只有真的没有浮层、也没有选中项（比如侧栏收起）时才隐藏。 */
      if (!el && !document.querySelector('.stage-sheet')) { pill.style.opacity = '0'; quiet = quiet || now; return }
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
        return
      }
      // active 切到按下项后就不用再顶着了（按住/拖动期间必须保留，否则跟手时拿不到矩形）
      if (!pressed && !dragging && pressEl && el === pressEl) { pressEl = null; pressRect = null }
      // 没有选中项（浮层打开中）时目标就是当前位置，胶囊不动也不消失
      const t = pressRect || (el ? rectOf(el) : { ...cur })

      if (!primed || reduceMotion) {
        cur.x = t.x; cur.y = t.y; cur.w = t.w; cur.h = t.h
        vel.x = 0; vel.y = 0; vel.w = 0; vel.h = 0
        primed = true
      }

      // 定步长子步进：帧率低也不会炸。k/ζ 取自 tokens（1400 / 0.70），213px 行程
      // ~120ms 落位，带一点点过冲，落地有咬合感。
      const steps = Math.max(1, Math.ceil(dt / 8))
      const hs = dt / steps / 1000
      const K = PILL.stiffness, C = PILL.damping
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

      // 咬住目标、无拖拽/回弹/按压 → 进入静止态（下帧起按 100ms 间隔轮询）
      const still = !dragging && !pendingRebound && !pressRect && !pressed &&
        Math.abs(cur.x - t.x) < 0.6 && Math.abs(cur.y - t.y) < 0.6 &&
        Math.abs(cur.w - t.w) < 0.6 && Math.abs(cur.h - t.h) < 0.6 &&
        Math.abs(vel.x) < 1 && Math.abs(vel.y) < 1 &&
        Math.abs(vel.w) < 1 && Math.abs(vel.h) < 1
      quiet = still ? (quiet || now) : 0
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(reboundTimer)
      clearTimeout(reboundFallback)
      clearTimeout(pressClearTimer)
      mq?.removeEventListener?.('change', onMq)
      nav.removeEventListener('pointerdown', onDown)
      nav.removeEventListener('click', onClickCapture, true)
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










