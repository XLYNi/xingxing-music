/*
 * 真弹簧（半隐式欧拉积分），替代 cubic-bezier 的"假过冲"。
 *
 * 为什么自己做：
 * 1. cubic-bezier 的过冲是画出来的，改形状要重算四个控制点，过冲量与回弹次数
 *    耦合在一起；
 * 2. 常见的 `stiffness + damping` 与 iOS 的 `k + ζ` 是同一式子的两种写法：
 *    ζ = damping / (2√stiffness)，过冲 = exp(-πζ/√(1-ζ²))。只有积分才能把
 *    "过冲 16%"变成可验收的结果；
 * 3. 动画中途可被新输入打断而不跳变，贝塞尔只能重新起一段。
 * 实现要点：质量固定 1，所有 spring 共用一个 rAF，空闲即停，不空转耗电。
 */

/** @typedef {{ step: (dt: number) => void }} SpringLike */

/** @type {Set<SpringLike>} */
const active = new Set()
let raf = 0
let last = 0

/** @param {number} now */
function tick(now) {
  // 掉帧时把步长夹住，否则积分会"炸"出去（切后台回来尤其明显）
  const dt = Math.min((now - last) / 1000, 1 / 30) || 1 / 60
  last = now
  /*
   * raf 先归零再跑：只要有一个 spring 的 onFrame 抛错（元素已被 React 摘掉、
   * 写样式时节点不在树上），不归零的话 raf 会一直留着旧 id，之后 schedule
   * 里的 `if (!raf)` 永远不成立 —— 整条弹簧链就此停摆，而且没有任何报错，表现就是「按下没反应、动画只走一帧」。这里逐个 try，坏掉的从 active 里摘掉。
   */
  raf = 0
  for (const s of active) {
    try {
      s.step(dt)
    } catch (e) {
      active.delete(s)
      if (typeof console !== 'undefined') console.warn('[spring] step failed, dropped', e)
    }
  }
  raf = active.size ? requestAnimationFrame(tick) : 0
}

/** @param {SpringLike} s */
function schedule(s) {
  active.add(s)
  if (!raf) {
    last = performance.now()
    raf = requestAnimationFrame(tick)
  }
}

export const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)')?.matches === true

/* ζ → damping。想按"过冲多少"来调，就用这个反算，别去猜 damping 数字。 */
/** @param {number} stiffness @param {number} zeta */
export const dampingFor = (stiffness, zeta) => 2 * zeta * Math.sqrt(stiffness)

/**
 * @param {object} o
 * @param {number} [o.value] 起始值
 * @param {number} [o.stiffness] 刚度，越大越快
 * @param {number} [o.damping] 阻尼，越大越不晃
 * @param {(v:number)=>void} [o.onFrame] 每帧回调（写样式用）
 * @param {() => void} [o.onSettle] 停稳后回调
 */
export function createSpring({ value = 0, stiffness = 300, damping = 20, onFrame, onSettle }) {
  let x = value
  let v = 0
  let target = value
  let running = false
  const k = stiffness
  const c = damping

  const spring = {
    /* 回调挂在对象上而不是构造参数里：调用方常常是"先建 spring、后绑 onFrame"，闭包捕获构造时那个 undefined 会让整条链静默不动。 */
    onFrame,
    onSettle,
    get value() {
      return x
    },
    set value(nv) {
      x = nv
      v = 0
      spring.onFrame && spring.onFrame(x)
    },
    get target() {
      return target
    },
    /* 当前速度（px/s）。给「沿运动方向拉长」用：形状跟着手上的速度变形，而不是跟位移变形 —— 停在终点时速度归零，形状才归圆。 */
    get velocity() {
      return v
    },
    /* 换目标：保留当前速度，这才有"接住手指速度"的物理感 */
    /** @param {number} next */
    to(next) {
      target = next
      if (prefersReducedMotion()) {
        x = next
        v = 0
        spring.onFrame && spring.onFrame(x)
        spring.onSettle && spring.onSettle()
        return
      }
      if (!running) {
        running = true
        schedule(spring)
      }
    },
    /* 直接给一个初速度（比如松手时手上的速度） */
    /** @param {number} speed */
    kick(speed) {
      // 减少动效模式不允许再被"甩"起来：直接落到当前目标，不启动弹簧
      if (prefersReducedMotion()) {
        v = 0
        x = target
        spring.onFrame && spring.onFrame(x)
        spring.onSettle && spring.onSettle()
        return
      }
      v = speed
      if (!running) {
        running = true
        schedule(spring)
      }
    },
    /** @param {number} dt */
    step(dt) {
      const a = -k * (x - target) - c * v
      v += a * dt
      x += v * dt
      // 收敛判据：位移与速度都够小
      if (Math.abs(x - target) < 0.0008 && Math.abs(v) < 0.02) {
        x = target
        v = 0
        running = false
        active.delete(spring)
        spring.onFrame && spring.onFrame(x)
        spring.onSettle && spring.onSettle()
        return
      }
      spring.onFrame && spring.onFrame(x)
    },
    stop() {
      running = false
      active.delete(spring)
    },
  }
  return spring
}
