import { useEffect, useRef } from 'react'
import { dampingFor } from './spring.js'

const SEG_K = 1200
const SEG_C = dampingFor(SEG_K, 0.8)

/* 分段选择的液态胶囊：手感与侧栏完全一套
   - 按下即压缩并飞向被按的那一项
   - 松手压着飞，落地那一刻从 1.08/.78 展开成 1.20 再落回
   - 按住当前选中项可以左右拖动胶囊，松手吸附最近一项并选中
   - 位移与尺寸都走欠阻尼弹簧（K=1200 / C=56），不是 CSS 过渡 */
export default function SegLiquid({ items, value, onChange, disabled = false, className = '' }) {
  const hostRef = useRef(null)
  const pillRef = useRef(null)
  const faceRef = useRef(null)
  // 父层传的常是内联箭头函数，每次渲染都是新的；主循环只挂一次，回调走 ref 取最新的
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    const host = hostRef.current
    const pill = pillRef.current
    const face = faceRef.current
    if (!host || !pill || !face) return

    const hostRect = () => host.getBoundingClientRect()
    const buttons = () => [...host.querySelectorAll('button')]
    const activeEl = () => buttons().find((b) => b.classList.contains('is-on'))
    const rectOf = (el) => {
      const r = el.getBoundingClientRect()
      const h = hostRect()
      return { x: r.left - h.left, y: r.top - h.top, w: r.width, h: r.height }
    }

    const cur = { x: 0, y: 0, w: 0, h: 0 }
    const vel = { x: 0, y: 0, w: 0, h: 0 }
    let primed = false

    let pressed = false
    let pressEl = null
    let pressRect = null
    let pressClearTimer = 0
    let pendingRebound = false
    let reboundFallback = 0
    let reboundTimer = 0
    let dragEnabled = false
    let dragging = false
    let dragStartX = 0
    let dragX = 0
    let justDragged = false

    const playRebound = () => {
      pendingRebound = false
      clearTimeout(reboundFallback)
      // 落地即松掉"按下的那一项"，目标重新交还给真正的选中项。
      // 否则按下项与选中项不一致时（例如按下瞬间弹层重排、点到了隔壁），
      // pressRect 会把胶囊拴在错的那颗按钮上，再也不回来。
      pressed = false
      pressEl = null
      pressRect = null
      clearTimeout(pressClearTimer)
      face.classList.remove('is-press')
      face.classList.remove('is-rebound')
      void face.offsetWidth
      face.classList.add('is-rebound')
      clearTimeout(reboundTimer)
      reboundTimer = setTimeout(() => face.classList.remove('is-rebound'), 650)
    }

    const onDown = (e) => {
      if (e.button !== 0) return
      const item = e.target?.closest?.('button')
      if (!item || item.disabled) return
      pressEl = item
      pressRect = rectOf(item)
      clearTimeout(pressClearTimer)
      pressed = true
      pendingRebound = false
      clearTimeout(reboundFallback)
      dragEnabled = item.classList.contains('is-on')
      dragStartX = e.clientX
      face.classList.add('is-press')
      face.classList.remove('is-rebound')
    }
    const onMove = (e) => {
      if (!pressed || !dragEnabled) return
      if (!dragging) {
        if (Math.abs(e.clientX - dragStartX) < 5) return
        dragging = true
        face.classList.remove('is-press')
        face.classList.add('is-drag')
        host.classList.add('is-pill-drag')
        vel.x = 0; vel.y = 0; vel.w = 0; vel.h = 0
      }
      const h = hostRect()
      const w = pressRect ? pressRect.w : 40
      dragX = Math.max(0, Math.min(e.clientX - h.left - w / 2, h.width - w))
    }
    const onUp = () => {
      if (!pressed) return
      pressed = false
      const wasDrag = dragging && dragEnabled
      dragging = false
      dragEnabled = false
      face.classList.remove('is-drag')
      host.classList.remove('is-pill-drag')

      if (wasDrag) {
        const w = pressRect ? pressRect.w : 40
        const mid = dragX + w / 2
        let best = null
        let bestD = Infinity
        for (const b of buttons()) {
          const r = rectOf(b)
          const d = Math.abs(r.x + r.w / 2 - mid)
          if (d < bestD) { bestD = d; best = b }
        }
        if (best) {
          pressEl = best
          pressRect = rectOf(best)
          clearTimeout(pressClearTimer)
          pressClearTimer = setTimeout(() => { pressEl = null; pressRect = null }, 600)
          if (!best.classList.contains('is-on')) best.click()
        }
        vel.x = 0; vel.y = 0; vel.w = 0; vel.h = 0
        playRebound()
        justDragged = true
        setTimeout(() => { justDragged = false }, 400)
        return
      }

      // 非拖动：压着飞，落地那一帧再展开；600ms 兜底防止卡在压缩态
      pendingRebound = true
      clearTimeout(reboundFallback)
      reboundFallback = setTimeout(playRebound, 600)
      clearTimeout(pressClearTimer)
      pressClearTimer = setTimeout(() => { pressEl = null; pressRect = null }, 600)
    }
    const onClickCapture = (e) => {
      if (!justDragged) return
      e.stopPropagation()
      e.preventDefault()
    }
    host.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    host.addEventListener('click', onClickCapture, true)

    let raf = 0
    let last = performance.now()
    const tick = (now) => {
      raf = requestAnimationFrame(tick)
      if (document.hidden) return
      const dt = Math.min(48, now - last)
      last = now

      const el = activeEl()
      if (!el) { pill.style.opacity = '0'; return }
      if (dragging && pressRect) {
        cur.x = dragX
        cur.y = pressRect.y
        cur.w = pressRect.w
        cur.h = pressRect.h
        pill.style.opacity = '1'
        pill.style.width = cur.w.toFixed(2) + 'px'
        pill.style.height = cur.h.toFixed(2) + 'px'
        pill.style.transform = `translate3d(${cur.x.toFixed(2)}px, ${cur.y.toFixed(2)}px, 0)`
        return
      }
      if (!pressed && !dragging && pressEl && el === pressEl) { pressEl = null; pressRect = null }
      const t = pressRect || rectOf(el)

      if (!primed) {
        cur.x = t.x; cur.y = t.y; cur.w = t.w; cur.h = t.h
        primed = true
      }
      const steps = Math.max(1, Math.ceil(dt / 8))
      const hs = dt / steps / 1000
      /* 分段胶囊的弹簧参数由 spring.js 统一换算：
         ζ0.8 → 过冲 1.5%。这里不能晃 —— 分段控件旁边就是正文，跳过头会抢注意力。 */
      const K = SEG_K, C = SEG_C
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

      if (pendingRebound && Math.abs(cur.x - t.x) <= 14) playRebound()

      pill.style.opacity = '1'
      pill.style.width = cur.w.toFixed(2) + 'px'
      pill.style.height = cur.h.toFixed(2) + 'px'
      pill.style.transform = `translate3d(${cur.x.toFixed(2)}px, ${cur.y.toFixed(2)}px, 0)`
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(reboundTimer)
      clearTimeout(reboundFallback)
      clearTimeout(pressClearTimer)
      host.removeEventListener('pointerdown', onDown)
      host.removeEventListener('click', onClickCapture, true)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  return (
    <div className={`seg-liquid ${className}`} ref={hostRef} data-disabled={disabled ? '1' : '0'}>
      <div className="seg-liquid-pill" ref={pillRef}>
        <div className="seg-liquid-face" ref={faceRef} />
      </div>
      {items.map(([v, label]) => (
        <button
          key={String(v)}
          type="button"
          disabled={disabled}
          className={value === v ? 'is-on' : ''}
          onClick={() => onChangeRef.current(v)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
