/*
 * 全局按压形变（"被挤扁，而不是缩小"）。不用 CSS :active + scale(.97)：
 * 等比缩小会让材质显得发死，真实材质受压是横宽竖矮 —— 横向 +、纵向 −，
 * 净面积几乎不变，所以看着"稳"。同一画面下，整体缩小的变化量约为挤扁的 3 倍，
 * 挤扁更"沉"。分档（尺寸越小，形变越保守，否则小按钮会像被捏扁的气球）：
 * · 大按钮/长条（高 ≥34）：1.10 / 0.90
 * · 小按钮（高 <34）：1.07 / 0.93
 * · 圆钮（宽高差 <4）：1.08 / 0.92
 * 弹簧分档（数值已收进 design/tokens.css 的 --ios-spring-*，这里只引用）：
 * · 按下 380 / ζ0.67 → 过冲 4.5%，"立刻响应、不晃"
 * · 松手 250 / ζ0.60 → 过冲 9.5%，"弹一下回来"
 * 拖动拉长：横向速度 px/ms × 0.15，上限 0.35。
 */

import { createSpring, prefersReducedMotion } from './spring.js'
import { springPair } from './springTokens.js'

/* 唯一真值在 tokens.css；这里的 fallback 与原数值逐位一致，CSS 没读到也不会变手感 */
const PRESS = springPair('press', 380, 0.67)
const RELEASE = springPair('release', 250, 0.6)

const SELECTOR = [
  '.soft-btn',
  '.play-btn',
  '.login-btn',
  '.login-switch button',
  '.filter-row button',
  '.ps-opts button',
  '.stage-back',
  '.lx-load-btn',
  '.nav-retry',
  // 播放条：走带三键、右侧图标键、歌词校准、左侧封面按钮（只有封面进入正在播放）
  '.controls button',
  '.bar-icon-btn',
  '.bar-calib button',
  '.bar-cover-btn',
  // 卡片族：按下几乎不动，靠一层压暗表示"吃住了"，放大反而会把封面顶出网格
  '.entry-card',
  '.scenario-card',
  '.track-row',
].join(',')

/** @typedef {HTMLElement & { __pressX?: number, __pressT?: number }} PressEl */
/** @typedef {{ stop: () => void, to: (value: number) => void }} PressSpring */
/** @typedef {{ press: number, stretch: number, ax: number, ay: number, pressSpring: PressSpring, stretchSpring: PressSpring }} PressState */

/** @type {WeakMap<PressEl, PressState>} */
const state = new WeakMap()
/* 记住"这一次按下的是谁"。不能用 pointerup 的 e.target 反推：按下后把指针移出元素再松手，target 已经是别的元素，形变会卡在按下态 —— 桌面鼠标非常容易出现。 */
/** @type {PressEl | null} */
let pressedEl = null
let installed = false

/*
 * 形变量按**宽度**分档，不按高度：高度只决定"这像不像按钮"，宽度才决定"放大 10% 会不会顶到邻居"。120px 的按钮横放 7% 是 8px，安全；1000px 的整行横放 1.5% 也有 15px，
 * 再大就撑出卡片。
 */
/** @param {HTMLElement} el */
function profileOf(el) {
  const r = el.getBoundingClientRect()
  const w = r.width
  const h = r.height
  if (Math.abs(w - h) < 4 && w <= 64) return { ax: 0.08, ay: -0.08 } // 圆钮
  if (h > 120) return { ax: 0.006, ay: -0.006 } // 卡片：只留一丝，压暗由 CSS 负责
  if (w > 300) return { ax: 0.015, ay: -0.015 } // 整行 / 长条
  if (w > 150) return { ax: 0.03, ay: -0.03 }
  if (w > 100) return { ax: 0.05, ay: -0.05 }
  return { ax: 0.07, ay: -0.07 }
}

/** @param {PressEl} el */
function ensure(el) {
  const prev = state.get(el)
  if (prev) return prev
  /** @type {PressState} */
  const s = /** @type {PressState} */ ({
    press: 0,
    stretch: 0,
    ax: 0,
    ay: 0,
    pressSpring: createSpring({
      stiffness: PRESS.stiffness,
      damping: PRESS.damping,
      onFrame: (v) => {
        s.press = v
        write()
      },
    }),
    stretchSpring: createSpring({
      stiffness: 220,
      damping: 22,
      onFrame: (v) => {
        s.stretch = v
        write()
      },
    }),
  })
  const write = () => {
    if (!el.isConnected) return
    const px = 1 + s.ax * s.press + s.stretch
    const py = 1 + s.ay * s.press
    el.style.scale = `${px.toFixed(4)} ${py.toFixed(4)}`
  }
  state.set(el, s)
  return s
}

/** @param {PressEl} el */
function release(el) {
  const s = state.get(el)
  el.classList.remove('is-down')
  if (!s) return
  s.pressSpring.stop()
  s.stretchSpring.stop()
  // 松手换一套更软的弹簧，才有"弹一下"
  const soft = createSpring({
    stiffness: RELEASE.stiffness,
    damping: RELEASE.damping,
    value: s.press,
    onFrame: (v) => {
      s.press = v
      s.pressSpring = soft
      if (!el.isConnected) return
      const px = 1 + s.ax * s.press + s.stretch
      const py = 1 + s.ay * s.press
      el.style.scale = `${px.toFixed(4)} ${py.toFixed(4)}`
    },
    onSettle: () => {
      // 松手弹簧可能先于 stretch 停稳；先停掉并归零，避免元素已从 WeakMap
      // 删除后 stretch 仍往 style 写残留 scale。
      s.stretchSpring.stop()
      s.stretch = 0
      el.style.scale = ''
      el.classList.remove('is-press-fx')
      state.delete(el)
    },
  })
  soft.to(0)
  s.stretchSpring.to(0)
}

/** @param {PointerEvent} e */
function onDown(e) {
  if (e.button !== 0) return
  if (prefersReducedMotion()) return
  const el = e.target instanceof Element ? /** @type {PressEl | null} */ (e.target.closest(SELECTOR)) : null
  if (!el || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return
  // 整行按压不能吃掉行内心形/删除等按钮；否则点按钮时整行一起被挤扁。
  if (el.matches('.track-row')) {
    const actionable =
      e.target instanceof Element
        ? e.target.closest('button, a, input, textarea, select, [role="button"]')
        : null
    if (actionable && actionable !== el) return
  }
  // 上一次的按下若没收到 pointerup（焦点被弹层抢走等），先把它收干净，别留一个僵住不动的元素
  if (pressedEl && pressedEl !== el) release(pressedEl)
  el.classList.add('is-press-fx')
  el.classList.add('is-down')
  const s = ensure(el)
  const p = profileOf(el)
  s.ax = p.ax
  s.ay = p.ay
  s.pressSpring.stop()
  s.pressSpring = createSpring({
    stiffness: PRESS.stiffness,
    damping: PRESS.damping,
    value: s.press,
    onFrame: (v) => {
      s.press = v
      const px = 1 + s.ax * s.press + s.stretch
      const py = 1 + s.ay * s.press
      if (el.isConnected) el.style.scale = `${px.toFixed(4)} ${py.toFixed(4)}`
    },
  })
  s.pressSpring.to(1)
  el.__pressX = e.clientX
  el.__pressT = performance.now()
  pressedEl = el
}

/** @param {PointerEvent} e */
function onMove(e) {
  const el = pressedEl
  if (!el || !el.__pressX) return
  const s = state.get(el)
  if (!s) return
  const dt = Math.max(performance.now() - (el.__pressT ?? 0), 8)
  const vx = Math.abs(e.clientX - el.__pressX) / dt
  if (Math.abs(e.clientX - el.__pressX) < 6) return
  el.__pressX = e.clientX
  el.__pressT = performance.now()
  const target = Math.min(vx * 0.15, 0.35)
  s.stretchSpring.to(target)
}

function onUp() {
  const el = pressedEl
  pressedEl = null
  if (!el) return
  el.__pressX = undefined
  release(el)
}

export function installPressFx() {
  if (typeof document === 'undefined' || installed) return
  installed = true
  // 用捕获阶段：React 的 onClick 不影响，且元素被替换时也能收到 pointerup
  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('pointermove', onMove, true)
  document.addEventListener('pointerup', onUp, true)
  document.addEventListener('pointercancel', onUp, true)
  // 返回卸载，避免 HMR 叠加 pointer 监听
  return () => {
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('pointermove', onMove, true)
    document.removeEventListener('pointerup', onUp, true)
    document.removeEventListener('pointercancel', onUp, true)
    installed = false
  }
}
