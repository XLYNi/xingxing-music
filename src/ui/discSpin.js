/*
 * 唱片自转：不用 `animation: spin 12s linear infinite`。固定时长的旋转动画
 * 暂停时会瞬间定住，而有惯性的黑胶不可能立刻静止。这里用一阶惯性：
 * omega 追 target，时间常数 τ。暂停按 exp 衰减收住（τ≈1.3s，约 3 秒才看不出
 * 在转），恢复播放约半秒起转。每帧累加角度；角速度收敛到 0 就停 rAF，不空转。
 * 角度存在模块级，换页回来接着转，不跳回 0。
 */

let lastAngle = 0

/**
 * @param {HTMLElement | null} el
 * @param {{ degPerSec?: number, tauStop?: number, tauStart?: number }} [options]
 */
export function createDiscSpin(el, { degPerSec = 30, tauStop = 1.35, tauStart = 0.45 } = {}) {
  if (!el) return { setPlaying() {}, stop() {} }
  let angle = lastAngle
  let omega = 0
  let target = 0
  let tau = tauStop
  let raf = 0
  let last = 0
  let alive = true

  const apply = () => {
    if (!alive || !el.isConnected) return
    el.style.transform = `rotate(${angle.toFixed(3)}deg)`
  }

  const tick = (/** @type {number} */ now) => {
    raf = 0
    if (!alive) return
    const dt = Math.min((now - last) / 1000, 1 / 20) || 1 / 60
    last = now
    // 一阶惯性：越接近目标越慢，天然是"缓出"，不需要额外的 easing
    omega += (target - omega) * Math.min(1, dt / tau)
    angle += omega * dt
    if (angle > 360) angle -= 360
    lastAngle = angle
    apply()
    // 停下判据：目标为 0 且角速度已看不出（<0.15°/s，12s 一圈是 30°/s）
    if (target === 0 && Math.abs(omega) < 0.15) {
      omega = 0
      return
    }
    raf = requestAnimationFrame(tick)
  }

  const kick = () => {
    if (raf) return
    last = performance.now()
    raf = requestAnimationFrame(tick)
  }

  apply()

  return {
    setPlaying(/** @type {boolean} */ on) {
      target = on ? degPerSec : 0
      // 起转比收住快：转起来是"上弦"，停下来是"泄力"
      tau = on ? tauStart : tauStop
      kick()
    },
    stop() {
      alive = false
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    },
  }
}
