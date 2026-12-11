/*
 * 拖动时的列表边缘自动滚动（自绘预览必须自己带）
 * ------------------------------------------------------------
 * 原生 HTML5 拖动的自动滚动由平台拖拽循环驱动，指针位置只有 OS 知道，实测在 Electron + CDP 注入下完全不动（真实指针也未启用）。队列不设上限之后，
 * 几百上千行的列表**必须**能在拖动中跨屏：否则用户只能先滚到落点、再回头按住歌，等于把排序键废掉。做法：复用 drag 事件的位置（与预览同一份数据源），自己推 scrollTop。-
 * 只在指针贴着可滚动容器的上下边缘 56px 内滚，速度按距离平方衰减；- 指针必须仍在容器水平范围内（拖去侧栏时立刻停，不做"看不见的滚动"）；- 到边界自然停；dragend / drop / 失焦全停。与
 * wheelSmooth 的关系：我们是"外部改位置"，它监听到位置差就会让位，互不打架。
 */

const EDGE = 56 // 进入边缘带 56px 才开始滚
const SPEED = 900 // 边缘处的最大速度（px/秒）；按时间积分，高刷屏不会翻倍

/** @type {{ x: number, y: number } | null} */
let pos = null
/** @type {HTMLElement | null} */
let box = null
let raf = 0
let alive = false
let lastT = 0
let installed = false

/** @param {number} x @param {number} y @returns {HTMLElement | null} */
function pickContainer(x, y) {
  let n = document.elementFromPoint(x, y)
  while (n && n !== document.body && n !== document.documentElement) {
    const cs = getComputedStyle(n)
    if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && n.scrollHeight - n.clientHeight > 2)
      return /** @type {HTMLElement} */ (n)
    n = n.parentElement
  }
  return null
}

/** @param {number} t */
function tick(t) {
  if (!alive || !pos || !box) {
    raf = 0
    lastT = 0
    return
  }
  const dt = lastT ? Math.min(64, t - lastT) : 16.7
  lastT = t
  const r = box.getBoundingClientRect()
  const inX = pos.x >= r.left - 8 && pos.x <= r.right + 8
  // 必须先在容器垂直范围内，才能按“离上/下边缘的距离”加速
  // 否则指针远在容器上方（dTop 为负）也会被当成贴顶，按最大速度一直滚。
  const inY = pos.y >= r.top - 8 && pos.y <= r.bottom + 8
  const dTop = pos.y - r.top
  const dBot = r.bottom - pos.y
  let dir = 0
  let f = 0
  if (inX && inY && dTop < EDGE) {
    dir = -1
    f = 1 - Math.max(0, dTop) / EDGE
  } else if (inX && inY && dBot < EDGE) {
    dir = 1
    f = 1 - Math.max(0, dBot) / EDGE
  }
  if (!dir) {
    raf = 0
    lastT = 0
    return
  } // 离开边缘就停，等下一次指针移动再唤醒
  const dy = dir * SPEED * Math.pow(f, 1.4) * (dt / 1000)
  const before = box.scrollTop
  box.scrollTop = before + dy
  if (box.scrollTop === before) {
    raf = 0
    lastT = 0
    return
  } // 已经到顶/到底
  raf = requestAnimationFrame(tick)
}

function wake() {
  if (!raf && alive) {
    lastT = 0
    raf = requestAnimationFrame(tick)
  }
}

/** @param {DragEvent} e */
function onDrag(e) {
  alive = true
  pos = { x: e.clientX, y: e.clientY }
  const c = pickContainer(pos.x, pos.y) || box
  if (c) box = c
  wake()
}

function stop() {
  alive = false
  pos = null
  box = null
  lastT = 0
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
  }
}

export function installDragAutoscroll() {
  if (typeof document === 'undefined' || installed) return
  installed = true
  // dragover 是每帧级别的指针来源（drag 会被 350ms 定时器限流，单靠它滚起来一顿一顿）
  document.addEventListener('dragover', onDrag, true)
  document.addEventListener('drag', onDrag, true)
  document.addEventListener('dragend', stop, true)
  document.addEventListener('drop', stop, true)
  window.addEventListener('blur', stop)
  // 返回卸载，避免 HMR 后重复监听拖拽
  return () => {
    document.removeEventListener('dragover', onDrag, true)
    document.removeEventListener('drag', onDrag, true)
    document.removeEventListener('dragend', stop, true)
    document.removeEventListener('drop', stop, true)
    window.removeEventListener('blur', stop)
    installed = false
    stop()
  }
}
