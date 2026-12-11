/*
 * 触摸 / 笔拖拽
 * ------------------------------------------------------------
 * HTML5 拖放（draggable + dragstart）在触摸屏与笔上根本不派发，平板模式和触屏笔记本
 * 因此完全拖不动。这里用指针事件补一条等价通道：
 *
 * 1. 长按 320ms（期间手指不能移动超过 8px）把这一行"拿起来"，出现同一张自绘卡片；
 * 2. 拖动时用 elementFromPoint 找指针下的落点——卡片 pointer-events:none，不会挡路；
 * 3. 松手时把动作交回已有的业务函数（队列排序 / 入队 / 加歌单），不复制一套队列逻辑。
 *
 * 一旦拿起就吞掉 touchmove：浏览器在长按阶段还没开始滚动，这时拦下来是最可靠的时机。
 * 未拿起前完全放行，列表照常惯性滚动。
 */
import { beginDragGhost, endDragGhost, moveDragGhost } from './dragGhost.js'

/** @typedef {import('../types/models').Track} Track */
/**
 * @typedef {{
 *   start: (index: number, track: Track, listId: string) => void,
 *   end: () => void,
 *   dropRow: (index: number, edge: 'before' | 'after') => void,
 *   dropQueueEnd: () => void,
 *   enqueue: () => void,
 *   addToPlaylist: () => void,
 * }} TouchDragHandlers
 */

/** @type {TouchDragHandlers | null} */
let bag = null
/** @param {TouchDragHandlers | null} next */
export function setTouchDragHandlers(next) {
  bag = next
}

const LONG_PRESS_MS = 320
const SLOP = 8

/** @type {{
 *   track: Track, index: number, listId: string,
 *   x: number, y: number, startX: number, startY: number,
 *   timer: number, lifted: boolean, moved: boolean,
 *   pointerId: number, marked: HTMLElement | null,
 * } | null} */
let active = null

/** @param {Element | null} el */
function clearMarks(el) {
  if (!el) return
  el.classList.remove('is-drop-before', 'is-drop-after', 'drop-on')
}

/** @param {number} x @param {number} y */
function resolveDrop(x, y) {
  const el = /** @type {HTMLElement | null} */ (document.elementFromPoint(x, y))
  if (!el) return null
  const row = /** @type {HTMLElement | null} */ (el.closest('.track-row'))
  if (row && row.closest('.queue-list')) {
    const index = Number(row.dataset.trackIndex)
    if (!Number.isInteger(index)) return null
    const box = row.getBoundingClientRect()
    const edge = /** @type {'before' | 'after'} */ (y < box.top + box.height / 2 ? 'before' : 'after')
    return { kind: /** @type {const} */ ('row'), el: row, index, edge }
  }
  if (el.closest('.queue-list'))
    return { kind: /** @type {const} */ ('queueEnd'), el: null, index: -1, edge: 'after' }
  const queueNav = el.closest('[data-drop="queue"]')
  if (queueNav) return { kind: /** @type {const} */ ('enqueue'), el: queueNav, index: -1, edge: 'after' }
  const playlistNav = el.closest('[data-drop="playlist"]')
  if (playlistNav)
    return { kind: /** @type {const} */ ('playlist'), el: playlistNav, index: -1, edge: 'after' }
  return null
}

/** @param {PointerEvent} e */
function onMove(e) {
  const a = active
  if (!a || e.pointerId !== a.pointerId) return
  if (!a.lifted) {
    if (Math.abs(e.clientX - a.startX) > SLOP || Math.abs(e.clientY - a.startY) > SLOP) {
      // 长按判定失败：用户是在滚列表，交还给浏览器
      cancel()
    }
    return
  }
  e.preventDefault()
  a.moved = true
  moveDragGhost(e.clientX, e.clientY)
  const hit = resolveDrop(e.clientX, e.clientY)
  if (a.marked && a.marked !== hit?.el) clearMarks(a.marked)
  if (!hit?.el) return
  const markEl = /** @type {HTMLElement} */ (hit.el)
  a.marked = markEl
  if (hit.kind === 'row') {
    markEl.classList.toggle('is-drop-before', hit.edge === 'before')
    markEl.classList.toggle('is-drop-after', hit.edge === 'after')
  } else if (hit.kind === 'enqueue' || hit.kind === 'playlist') {
    markEl.classList.add('drop-on')
  }
}

/** @param {PointerEvent} e */
function onUp(e) {
  const a = active
  if (!a || e.pointerId !== a.pointerId) return
  if (!a.lifted) {
    cancel()
    return
  }
  const hit = resolveDrop(e.clientX, e.clientY)
  const { index } = a
  cleanup()
  if (!bag) return
  try {
    if (hit?.kind === 'row') {
      // 原地下手又原地松手不算排序，避免误触把行挪位
      if (hit.index !== index || hit.edge !== 'before') bag.dropRow(hit.index, hit.edge)
    } else if (hit?.kind === 'queueEnd') {
      bag.dropQueueEnd()
    } else if (hit?.kind === 'enqueue') {
      bag.enqueue()
    } else if (hit?.kind === 'playlist') {
      bag.addToPlaylist()
    }
  } finally {
    // 触摸路径没有 dragend：用完必须自己把拖拽引用收干净，否则下一次拖拽会拿旧曲目
    bag.end()
  }
}

function cancel() {
  cleanup()
  bag?.end()
}

function cleanup() {
  const a = active
  active = null
  if (!a) return
  clearTimeout(a.timer)
  document.removeEventListener('pointermove', onMove, true)
  document.removeEventListener('pointerup', onUp, true)
  document.removeEventListener('pointercancel', cancel, true)
  document.removeEventListener(
    'touchmove',
    blockTouch,
    /** @type {AddEventListenerOptions} */ ({ passive: false }),
  )
  clearMarks(a.marked)
  endDragGhost(true)
}

/** @param {TouchEvent} e */
function blockTouch(e) {
  if (active?.lifted) e.preventDefault()
}

/**
 * 触摸/笔按下时调用。鼠标走原生 HTML5 拖放，不进这里。
 * @param {import('../types/models').Track} track
 * @param {number} index
 * @param {string} listId
 * @param {{ pointerId: number, pointerType: string, clientX: number, clientY: number }} e
 */
export function beginTouchDrag(track, index, listId, e) {
  if (!bag || active) return
  if (e.pointerType === 'mouse') return
  const a = {
    track,
    index,
    listId,
    x: e.clientX,
    y: e.clientY,
    startX: e.clientX,
    startY: e.clientY,
    timer: 0,
    lifted: false,
    moved: false,
    pointerId: e.pointerId,
    marked: /** @type {HTMLElement | null} */ (null),
  }
  active = a
  bag.start(index, track, listId)
  document.addEventListener('pointermove', onMove, true)
  document.addEventListener('pointerup', onUp, true)
  document.addEventListener('pointercancel', cancel, true)
  document.addEventListener('touchmove', blockTouch, { passive: false })
  a.timer = window.setTimeout(() => {
    if (!active || active.index !== index) return
    active.lifted = true
    beginDragGhost(track, active.startX, active.startY, { fx: 0.5, fy: 0.5 })
    navigator.vibrate?.(8)
  }, LONG_PRESS_MS)
}
