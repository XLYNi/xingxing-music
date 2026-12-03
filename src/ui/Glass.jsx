import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { applyGlass } from './glassSurface'
import { SQUIRCLE_K } from './shapeSDF'

/*
 * 液态玻璃面板：把 applyGlass 装到宿主面板上（侧栏 / 播放条）。
 * 材质细节在 glassSurface.js，这里只负责挂载与清理。
 *
 * band / strength 不传时由 applyGlass 按面板尺寸自动取档；
 * diffuse 是功能层专用的扩散半径，0 表示只做折射。
 * radius 默认不传，以 CSS border-radius 为唯一真值；传入会覆盖 CSS，
 * 两者不一致时角部会出现缝隙。squircle 默认 SQUIRCLE_K，与 CSS
 * `corner-shape: squircle` 同一条曲线；胶囊形由 powerFor 退回圆弧。
 * rim 开启后绘制边缘高光：iOS 的边缘高光属于菲涅尔反射，这里用固定定位的
 * 1.5px 环，角度跟随指针，避免被面板滚动或位移裁掉。
 */
/**
 * @typedef {Object} GlassProps
 * @property {number} [radius]
 * @property {number} [band]
 * @property {number} [strength]
 * @property {number} [diffuse]
 * @property {number} [squircle]
 * @property {boolean} [rim]
 * @property {boolean} [rimOnHover]
 */

/** @param {GlassProps} props */
export default function Glass({
  radius = undefined,
  band = undefined,
  strength = undefined,
  diffuse = 0,
  squircle = SQUIRCLE_K,
  rim = false,
  rimOnHover = false,
}) {
  const ref = useRef(/** @type {HTMLDivElement | null} */ (null))
  const rimRef = useRef(/** @type {HTMLDivElement | null} */ (null))

  useEffect(() => {
    const host = ref.current?.parentElement
    if (!host) return
    const dispose = applyGlass(host, { radius, band, strength, diffuse, squircle })
    return dispose
  }, [radius, band, strength, diffuse, squircle])

  useEffect(() => {
    if (!rim) return
    const el = rimRef.current
    const host = ref.current?.parentElement
    if (!el || !host) return

    let geometryFrame = 0
    let moveFrame = 0
    /** @type {PointerEvent | null} */
    let pointerEvent = null
    let transitionFrame = 0
    let transitionUntil = 0

    const paintGeometry = () => {
      geometryFrame = 0
      const r = host.getBoundingClientRect()
      const shape = getComputedStyle(host)
      el.style.left = `${r.left}px`
      el.style.top = `${r.top}px`
      el.style.width = `${r.width}px`
      el.style.height = `${r.height}px`
      el.style.borderRadius = shape.borderRadius
      el.style.setProperty('corner-shape', shape.getPropertyValue('corner-shape'))
    }

    const scheduleGeometry = () => {
      if (geometryFrame) return
      geometryFrame = requestAnimationFrame(paintGeometry)
    }

    const paintAngle = () => {
      moveFrame = 0
      if (!pointerEvent) return
      const r = host.getBoundingClientRect()
      const dx = pointerEvent.clientX - (r.left + r.width / 2)
      const dy = pointerEvent.clientY - (r.top + r.height / 2)
      const raw = (Math.atan2(dy, dx) * 180) / Math.PI + 90
      const angle = ((raw % 360) + 360) % 360
      el.style.setProperty('--glass-rim-angle', `${angle.toFixed(1)}deg`)
    }

    /** @param {PointerEvent} e */
    const onPointerMove = (e) => {
      pointerEvent = e
      if (rimOnHover) el.classList.add('is-visible')
      if (moveFrame) return
      moveFrame = requestAnimationFrame(paintAngle)
    }

    const onPointerEnter = () => {
      if (rimOnHover) el.classList.add('is-visible')
    }

    const onPointerLeave = () => {
      pointerEvent = null
      if (moveFrame) cancelAnimationFrame(moveFrame)
      moveFrame = 0
      if (rimOnHover) el.classList.remove('is-visible')
      el.style.setProperty('--glass-rim-angle', '135deg')
    }

    // 侧栏 is-lifted 只改 margin-top，ResizeObserver 不会触发
    // 在 transition 期间逐帧跟一次，避免固定定位的高光环比面板慢 0.3s。
    const followTransition = () => {
      scheduleGeometry()
      if (performance.now() < transitionUntil) {
        transitionFrame = requestAnimationFrame(followTransition)
      } else {
        transitionFrame = 0
      }
    }

    /** @param {TransitionEvent} e */
    const onTransitionRun = (e) => {
      if (e.target !== host || e.propertyName !== 'margin-top') return
      transitionUntil = performance.now() + 420
      if (!transitionFrame) transitionFrame = requestAnimationFrame(followTransition)
    }

    el.style.setProperty('--glass-rim-angle', '135deg')
    paintGeometry()
    // 页面加载时指针已经停在侧栏上：不必等下一次 pointermove 才亮起。
    if (rimOnHover && host.matches(':hover')) el.classList.add('is-visible')

    const ro = new ResizeObserver(scheduleGeometry)
    ro.observe(host)
    window.addEventListener('resize', scheduleGeometry)
    window.addEventListener('scroll', scheduleGeometry, true)
    host.addEventListener('pointermove', onPointerMove)
    host.addEventListener('pointerenter', onPointerEnter)
    host.addEventListener('pointerleave', onPointerLeave)
    host.addEventListener('transitionrun', onTransitionRun)

    return () => {
      if (geometryFrame) cancelAnimationFrame(geometryFrame)
      if (moveFrame) cancelAnimationFrame(moveFrame)
      if (transitionFrame) cancelAnimationFrame(transitionFrame)
      ro.disconnect()
      window.removeEventListener('resize', scheduleGeometry)
      window.removeEventListener('scroll', scheduleGeometry, true)
      host.removeEventListener('pointermove', onPointerMove)
      host.removeEventListener('pointerenter', onPointerEnter)
      host.removeEventListener('pointerleave', onPointerLeave)
      host.removeEventListener('transitionrun', onTransitionRun)
    }
  }, [rim, rimOnHover])

  return (
    <>
      <div className="glass-layer" ref={ref} aria-hidden="true" />
      {rim &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={`glass-rim${rimOnHover ? ' is-hover-only' : ''}`}
            ref={rimRef}
            aria-hidden="true"
          />,
          document.body,
        )}
    </>
  )
}
