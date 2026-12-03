/*
 * 桌面歌词拖动几何（纯函数）。
 *
 * 主进程按住时只记一次窗口 bounds 与光标，之后每次采样把窗口平移同样的
 * 光标位移；碰到工作区边缘就把锚点重设到当前位置，避免“越拖越远、抓不住”。
 * 这里不碰 BrowserWindow，方便用普通 node:test 覆盖边缘与重锚逻辑。
 */

/** @param {unknown} value @param {number} [fallback] */
function finite(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/**
 * @typedef {{
 *   x: number, y: number, width: number, height: number,
 *   cursorX: number, cursorY: number,
 *   minX: number, maxX: number, minY: number, maxY: number,
 *   lastX: number, lastY: number,
 * }} LyricsDragState
 */

/**
 * @param {{
 *   bounds?: { x?: number, y?: number, width?: number, height?: number },
 *   cursor?: { x?: number, y?: number },
 *   workArea?: { x?: number, y?: number, width?: number, height?: number },
 * }} [input]
 * @returns {LyricsDragState}
 */
function createLyricsDragState({ bounds, cursor, workArea } = {}) {
  const b = bounds || {}
  const c = cursor || {}
  const wa = workArea || {}
  const x = finite(b.x)
  const y = finite(b.y)
  const width = Math.max(0, finite(b.width))
  const height = Math.max(0, finite(b.height))
  const areaX = finite(wa.x)
  const areaY = finite(wa.y)
  return {
    x,
    y,
    width,
    height,
    cursorX: finite(c.x),
    cursorY: finite(c.y),
    minX: areaX,
    maxX: Math.max(areaX, areaX + finite(wa.width) - width),
    minY: areaY,
    maxY: Math.max(areaY, areaY + finite(wa.height) - height),
    lastX: x,
    lastY: y,
  }
}

/**
 * @param {LyricsDragState} state
 * @param {{ x?: number, y?: number }} [pointer]
 * @returns {{ state: LyricsDragState, x: number, y: number, moved: boolean }}
 */
function stepLyricsDrag(state, pointer) {
  const p = pointer || {}
  const cursorX = finite(p.x, state.cursorX)
  const cursorY = finite(p.y, state.cursorY)
  const wantX = state.x + cursorX - state.cursorX
  const wantY = state.y + cursorY - state.cursorY
  const x = Math.round(Math.min(Math.max(wantX, state.minX), state.maxX))
  const y = Math.round(Math.min(Math.max(wantY, state.minY), state.maxY))
  const next = { ...state }

  // 顶到工作区边缘就重新锚定：光标还能继续走、窗口走不动；不重锚的话，
  // 手指退回来要先补完这段越界距离窗口才动。
  if (x !== Math.round(wantX)) {
    next.x = x
    next.cursorX = cursorX
  }
  if (y !== Math.round(wantY)) {
    next.y = y
    next.cursorY = cursorY
  }

  const moved = x !== state.lastX || y !== state.lastY
  if (moved) {
    next.lastX = x
    next.lastY = y
  }
  return { state: next, x, y, moved }
}

module.exports = { createLyricsDragState, stepLyricsDrag }
