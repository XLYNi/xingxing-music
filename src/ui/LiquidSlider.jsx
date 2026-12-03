import { useEffect, useRef, useState } from 'react'
import { createSpring } from './spring.js'
import { springPair } from './springTokens.js'

/* 唯一真值在 tokens.css；fallback 与原值一致（250/ζ0.6、300/ζ0.5） */
const SLIDER = springPair('slider', 250, 0.6)
const KNOB = springPair('knob', 300, 0.5)

/*
 * 滑杆：轨道自绘 + 拇指走弹簧 + 按住变 1.5× 放大镜。为什么不用原生 input 的 thumb 画：1. 伪元素 thumb 吃不到 backdrop-filter，"放大镜"就只能是一张贴图，
 * 做不到；2. 原生 thumb 的位移是系统插值，接管不了速度，拖动时带不上惯性；3. 原生 thumb 尺寸被 CSS 定死，按下放大只能 transform: scale，白边会跟着一起变粗。
 * 所以视觉层全自绘，input 退化成"键盘 + 无障碍"入口（opacity 0 / pointer-events none，仍可 Tab 聚焦、方向键调值）。放大镜的 backdrop-filter
 * 面积只有 18px，是局部透镜，不是拿 blur 冒充整块玻璃。
 */

const R = 6 // 拇指基准半径（直径 12px，与静止态一致）

/** @typedef {{ value?: number, min?: number, max?: number, step?: number, onChange?: (value: number) => void, ariaLabel?: string, ariaValueText?: string, className?: string, onPressChange?: (pressed: boolean) => void, disabled?: boolean }} LiquidSliderProps */

/*
 * 橡皮筋：手推得再远，玻璃也只肯走这么多，而且越推越不肯走。
 * 映射取渐近曲线 f(x) = (1 − 1/(0.55·x/d + 1))·d：
 * x 是手推出去的距离，d 是永远碰不到的渐近上限。x→0 时斜率约 0.55；
 * x→∞ 时 f→d，再也推不动。d 不写死，要跟轨道自身长度成比例：
 * 播放条音量轨道只有 54px，写死 18 会让拇指一越界就盖住旁边的小喇叭图标；
 * 进度条 800px 宽，18 才够看出来。取 usable×12%，夹在 6–18。
 */
/** @param {number} usable */
const elasticD = (usable) => Math.min(18, Math.max(6, usable * 0.12))
/** @param {number} ov @param {number} usable */
const elastic = (ov, usable) => {
  if (ov <= 0) return 0
  const d = elasticD(usable)
  return d * (1 - 1 / ((0.55 * ov) / d + 1))
}

/** @param {LiquidSliderProps} props */
export default function LiquidSlider({
  value = 0,
  min = 0,
  max = 1,
  step,
  onChange,
  ariaLabel,
  ariaValueText,
  className = '',
  onPressChange = undefined,
  disabled = false,
}) {
  const hostRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const knobRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const fillRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const [pressed, setPressed] = useState(false)
  const pressedRef = useRef(false)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onPressRef = useRef(onPressChange)
  onPressRef.current = onPressChange
  /* disabled 只影响交互入口（指针/键盘），不重建 spring：值本身仍会随外部同步。放在 ref 里，pointerdown 才是唯一判定点，effect 依赖不用加它。 */
  const disabledRef = useRef(disabled)
  disabledRef.current = disabled
  const syncRef = useRef(/** @type {((instant: boolean) => void) | null} */ (null))

  const ratio = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0
  const ratioRef = useRef(ratio)
  ratioRef.current = ratio

  useEffect(() => {
    const host = hostRef.current
    const knob = knobRef.current
    const fill = fillRef.current
    if (!host || !knob) return

    const cur = { x: R, sc: 1, w: 0 }
    /* 拖出轨道之后的视觉越界量（已过弹性映射，带符号）。非 0 期间 sX 由手指直接驱动，syncRef 不能再把它拽回 clamp 位置，否则越界那几像素会被 React 的图标值抹掉。 */
    const over = { v: 0 }
    const lastT = { v: 0 }
    /*
     * 手指速度采样：给松手回弹提供初速度。不能用弹簧自己的 velocity ——
     * 拖动期间 sX 每帧都被改目标，它的 v 是追目标的加速度结果，不是手的速度。
     */
    const lastPt = { x: 0, t: 0, v: 0 }
    const apply = () => {
      /*
       * 沿运动方向拉长：速度 1400px/s 时拉满 16%，垂直方向只收 55% 的拉伸量，
       * 面积近似守恒，读起来是"被推着长了"，不是"变大了"。停下速度归零，
       * 形状自己回圆。
       */
      const sp = Math.abs(sX.velocity)
      const st = Math.min(0.16, (sp / 1400) * 0.16)
      const sx = cur.sc * (1 + st)
      const sy = cur.sc * (1 - st * 0.55)
      knob.style.transform = `translate3d(${(cur.x - R).toFixed(2)}px, 0, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`
      /* 填充不能跟着越界量一起溢出轨道，否则条末端会挂出一截灰 */
      if (fill) fill.style.width = Math.max(0, Math.min(cur.w || cur.x, cur.x)).toFixed(2) + 'px'
    }

    const sX = createSpring({ value: R, stiffness: SLIDER.stiffness, damping: SLIDER.damping })
    const sS = createSpring({ value: 1, stiffness: KNOB.stiffness, damping: KNOB.damping })
    sX.onFrame = (v) => {
      cur.x = v
      apply()
    }
    sS.onFrame = (v) => {
      cur.sc = v
      apply()
    }

    const targetX = () => R + ratioRef.current * Math.max(0, host.clientWidth - 2 * R)

    syncRef.current = (instant) => {
      /* 越界拖拽期间由手指驱动，别在这里改成 clamp 目标（不然弹性位移每帧被打回去） */
      if (!instant && over.v !== 0) return
      const t = targetX()
      if (instant) {
        sX.value = t // setter 会顺带 onFrame，避免首帧从 0 飞进来
        cur.w = host.clientWidth
        apply()
      } else {
        sX.to(t)
      }
    }
    syncRef.current(true)

    const ro = new ResizeObserver(() => syncRef.current && syncRef.current(true))
    ro.observe(host)

    /** @param {number} t */
    const toValue = (t) => {
      let v = min + t * (max - min)
      if (step) v = min + Math.round((v - min) / step) * step
      return Math.min(max, Math.max(min, v))
    }

    /* 一次拖拽 = 一个不 clamp 的原始位置：t 负责值（照旧 clamp 到 0–1），越界量负责形状（过弹性映射后只走很小一段）。 */
    /** @param {number} clientX */
    const drive = (clientX) => {
      const rect = host.getBoundingClientRect()
      const usable = Math.max(1, rect.width - 2 * R)
      cur.w = rect.width
      /* 先采速度（像素/秒），再做值映射 */
      const now = performance.now()
      if (lastPt.t) {
        lastPt.v = ((clientX - lastPt.x) / Math.max(now - lastPt.t, 1)) * 1000
      }
      lastPt.x = clientX
      lastPt.t = now
      const raw = (clientX - rect.left - R) / usable
      const t = Math.min(1, Math.max(0, raw))
      const ov = raw < 0 ? raw * usable : raw > 1 ? (raw - 1) * usable : 0
      over.v = ov === 0 ? 0 : Math.sign(ov) * elastic(Math.abs(ov), usable)
      lastT.v = t
      sX.to(R + t * usable + over.v)
      if (onChangeRef.current) onChangeRef.current(toValue(t))
    }

    /** @param {PointerEvent} e */
    const down = (e) => {
      if (disabledRef.current) return
      if (e.pointerType === 'mouse' && e.button !== 0) return
      e.preventDefault()
      pressedRef.current = true
      setPressed(true)
      sS.to(1.5)
      if (onPressRef.current) onPressRef.current(true)
      try {
        host.setPointerCapture(e.pointerId)
      } catch {
        /* 无指针捕获的浏览器直接退化成冒泡 */
      }
      drive(e.clientX)
    }
    /** @param {PointerEvent} e */
    const move = (e) => {
      if (!pressedRef.current) return
      drive(e.clientX)
    }
    const up = () => {
      if (!pressedRef.current) return
      pressedRef.current = false
      setPressed(false)
      sS.to(1)
      /* 松手这一刻橡皮筋松掉：目标回到 clamp 位置，弹簧自己会带一点点过冲弹回去 */
      over.v = 0
      sX.to(R + lastT.v * Math.max(0, host.clientWidth - 2 * R))
      /* 松手初速度：只有手确实在动才给（静置点一下不该飞）。上限 ±900 px/s —— 滑杆行程只有几十像素，再高会直接冲过头。 */
      const v0 = Math.max(-900, Math.min(900, lastPt.v))
      lastPt.v = 0
      lastPt.t = 0
      if (Math.abs(v0) > 40) sX.kick(v0)
      if (onPressRef.current) onPressRef.current(false)
    }

    host.addEventListener('pointerdown', down)
    host.addEventListener('pointermove', move)
    host.addEventListener('pointerup', up)
    host.addEventListener('pointercancel', up)

    return () => {
      ro.disconnect()
      sX.stop()
      sS.stop()
      syncRef.current = null
      host.removeEventListener('pointerdown', down)
      host.removeEventListener('pointermove', move)
      host.removeEventListener('pointerup', up)
      host.removeEventListener('pointercancel', up)
    }
  }, [min, max, step])

  // 外部改值（按键、跳转、换歌）：换目标但保留速度，不重建 spring
  useEffect(() => {
    if (syncRef.current) syncRef.current(false)
  }, [ratio])

  return (
    <div
      ref={hostRef}
      className={`lq-slider ${pressed ? 'is-pressed' : ''} ${disabled ? 'is-disabled' : ''} ${className}`}
      aria-disabled={disabled || undefined}
    >
      <div className="lq-rail" />
      <div className="lq-fill" ref={fillRef} />
      <div className="lq-knob" ref={knobRef} />
      <input
        className="lq-input"
        type="range"
        min={min}
        max={max}
        step={step || 'any'}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-valuetext={ariaValueText}
        onChange={(e) => onChangeRef.current && onChangeRef.current(Number(e.target.value))}
      />
    </div>
  )
}
