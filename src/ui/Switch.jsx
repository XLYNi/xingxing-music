/* iOS 开关（Switch）
   用途边界：只表达「一个二值状态」，且必须挂在列表行里 —— 行文本就是它的标签。
   状态差异同时靠位置与颜色：关 = 灰轨 + 圆在左；开 = 强调色轨 + 圆在右（色盲也能分辨）。

   动效（2026-11-24 起改真弹簧，不再用 cubic-bezier 伪造）：
   · 位移 stiffness 250 / ζ0.6（过冲 9.5%）：横向"滑到站再稳一下"；
   · 形变 stiffness 250 / ζ0.7（过冲 4.6%）：纵向收得更快，
     两个方向因此**不同步收口** —— 这就是果冻感的唯一来源，不是额外加抖动；
   · 按住：横向拉长、纵向压扁（1.16 / 0.94），拇指同时变半透明玻璃珠；
   · 静息（仅开启态）：球身内一层极淡流光缓慢自转 —— 逐帧实测视频里停住的玻璃球仍在动，
     静止的玻璃不该是贴图；
   · 降低动态模式：全部直给，不跑 spring。 */
import { useEffect, useRef } from 'react'
import { createSpring, dampingFor } from './spring.js'

const TRAVEL = 17 // 轨 51 − 球 29 − 左右各 2 = 18；再减 1，给"按下横拉 1.12"留出不越轨的余量

export default function Switch({ checked, onChange, label, disabled = false }) {
  const knob = useRef(null)
  const springs = useRef(null)
  const press = useRef(false)

  // 首帧状态只在挂载那一枪用一次；后面所有变化由下面那个 effect 推给弹簧。
  const initialChecked = useRef(checked)

  useEffect(() => {
    const el = knob.current
    if (!el) return
    const tx = createSpring({ stiffness: 250, damping: dampingFor(250, 0.6), value: initialChecked.current ? TRAVEL : 0 })
    const sx = createSpring({ stiffness: 250, damping: dampingFor(250, 0.7), value: 1 })
    const sy = createSpring({ stiffness: 250, damping: dampingFor(250, 0.7), value: 1 })
    const paint = (x, ix, iy) => {
      if (!el.isConnected) return
      el.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(${ix.toFixed(3)}, ${iy.toFixed(3)})`
      /* 球左缘的绝对位置写给轨道：CSS 用它在球周围画"被顶起的一圈"。
         球是 transform 移动的，CSS 拿不到，只能由这里逐帧推出去（同一帧、同一次写）。 */
      el.parentElement?.style.setProperty('--kn', (2 + x).toFixed(1) + 'px')
    }
    let cx = tx.value
    let cix = 1
    let ciy = 1
    tx.onFrame = (v) => {
      cx = v
      paint(cx, cix, ciy)
    }
    sx.onFrame = (v) => {
      cix = v
      paint(cx, cix, ciy)
    }
    sy.onFrame = (v) => {
      ciy = v
      paint(cx, cix, ciy)
    }
    springs.current = { tx, sx, sy }
    paint(cx, cix, ciy)
    return () => {
      tx.stop()
      sx.stop()
      sy.stop()
      springs.current = null
    }
  }, [])

  useEffect(() => {
    springs.current?.tx.to(checked ? TRAVEL : 0)
  }, [checked])

  const down = () => {
    if (disabled) return
    press.current = true
    knob.current?.classList.add('is-glass')
    // 拇指是球，不是药片：横向拉长 1.12、纵向不压反鼓 1.04（"变成一颗玻璃珠"）；
    // 纵向用 ζ0.7 先收、横向用 ζ0.6 后收，两个方向错峰落地 —— 果冻感由此而来
    springs.current?.sx.to(1.12)
    springs.current?.sy.to(1.105)
  }
  const up = () => {
    if (!press.current) return
    press.current = false
    knob.current?.classList.remove('is-glass')
    springs.current?.sx.to(1)
    springs.current?.sy.to(1)
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked ? 'true' : 'false'}
      aria-label={label}
      disabled={disabled}
      className={'switch' + (checked ? ' is-on' : '')}
      onClick={() => onChange(!checked)}
      onPointerDown={down}
      onPointerUp={up}
      onPointerLeave={up}
      onPointerCancel={up}
    >
      <span className="switch-knob" aria-hidden="true" ref={knob} />
    </button>
  )
}
