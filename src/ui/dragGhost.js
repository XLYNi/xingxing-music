/*
 * 自绘拖拽预览（批 6 补完：把系统缩略图换成我们自己的卡片）
 * ------------------------------------------------------------
 * 原生 HTML5 拖动有两个硬限制：1. 系统缩略图由平台画，尺寸与我们 48px 的行完全不成比例（一块半透明大图，看起来像"拖着一张截图"，不像"拿起了一首歌"）；2. setDragImage 只能在
 * dragstart 里调一次，之后无法更新，做不到跟手。做法：把系统影像替换成 1×1 透明画布（等于关掉平台缩略图），用 drag 事件给出的 clientX/clientY 驱动一张 fixed 卡片。
 * 实测 drag 事件随指针移动逐次触发（28ms 一档，真实鼠标更快），坐标有效。位置用指数逼近（时间常数 45ms）而不是直接赋值：把 30Hz 的采样
 * 平滑成 60fps 的视觉，既跟手又不断续；降低动态时退化为 1:1。材质：拿起的物体保留它自己的材质（内容层实色面），只加"浮起"。所以这里不挂 backdrop-filter ——
 * 拖动时卡片会经过侧栏与播放条，再叠一层玻璃就变成我们明令禁止的"叠玻璃"。------------------------------------------------------------
 * 约定：只由 TrackRow 调用；单例；不进 React 状态，避免列表重渲染。
 */
import { thumbUrl } from '../lib/trackUtils.js'

/** @typedef {import('../types/models').Track} GhostTrack */

const W = 228
const H = 60
const OFF_X = 16 // 卡片在指针右侧：侧栏落点在左边，天然不挡
const OFF_Y = -70 // 整张卡都在指针上方（底部离指针 10px）：落点行的中心永远看得见
// —— 手指会挡住预览，鼠标不会；把预览让开，落点才是主角
const EDGE = 8
const TAU = 18 // 逼近时间常数（ms）：约 1 帧滞后，既跟手又不抖

const SOURCE_LABEL = { netease: '网易云', qishui: '汽水', qq: 'QQ' }

/** @type {HTMLDivElement | null} */
let el = null
let alive = false
let installed = false
let tgtX = 0
let tgtY = 0
let curX = 0
let curY = 0
let raf = 0
let lastT = 0

const reduceMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** @param {number} v @param {number} min @param {number} max */
const clamp = (v, min, max) => (v < min ? min : v > max ? max : v)

/** @param {GhostTrack | null | undefined} track */
function subLabel(track) {
  const artist = track?.artist || ''
  const src = track?.source
  if (src && src !== 'local') {
    const tag =
      src === 'lx'
        ? track.platform
          ? '落雪·' + String(track.platform).toUpperCase()
          : '落雪'
        : /** @type {Record<string, string>} */ (SOURCE_LABEL)[src] || ''
    return tag ? tag + ' · ' + artist : artist
  }
  return artist || '本地曲目'
}

/** @param {GhostTrack} track @returns {HTMLDivElement} */
function build(track) {
  const root = document.createElement('div')
  root.className = 'drag-ghost'
  root.setAttribute('aria-hidden', 'true')

  const inner = document.createElement('div')
  inner.className = 'drag-ghost-in'

  if (track?.image) {
    const img = document.createElement('img')
    img.className = 'drag-ghost-cover'
    img.src = thumbUrl(track.image, 96)
    img.alt = ''
    img.draggable = false
    img.addEventListener('error', () => {
      img.replaceWith(placeholderCover())
    })
    inner.appendChild(img)
  } else {
    inner.appendChild(placeholderCover())
  }

  const text = document.createElement('div')
  text.className = 'drag-ghost-text'
  const title = document.createElement('span')
  title.className = 'drag-ghost-title'
  title.textContent = track?.title || '未命名曲目'
  const sub = document.createElement('span')
  sub.className = 'drag-ghost-sub'
  sub.textContent = subLabel(track)
  text.appendChild(title)
  text.appendChild(sub)
  inner.appendChild(text)

  root.appendChild(inner)
  return root
}

function placeholderCover() {
  const span = document.createElement('span')
  span.className = 'drag-ghost-cover is-ph'
  return span
}

/** @param {number} x @param {number} y */
function place(x, y) {
  if (!el) return
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
}

/** @param {number} x @param {number} y @returns {[number, number]} */
function clampTarget(x, y) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  return [clamp(x, EDGE, Math.max(EDGE, vw - W - EDGE)), clamp(y, EDGE, Math.max(EDGE, vh - H - EDGE))]
}

/** @param {number} t */
function tick(t) {
  if (!alive || !el) return
  const dt = lastT ? Math.min(64, t - lastT) : 16.7
  lastT = t
  const k = reduceMotion() ? 1 : 1 - Math.exp(-dt / TAU)
  curX += (tgtX - curX) * k
  curY += (tgtY - curY) * k
  // 亚像素收尾：距离够近就直接落到目标，避免 1px 上下的永久追赶
  if (Math.abs(tgtX - curX) < 0.6) curX = tgtX
  if (Math.abs(tgtY - curY) < 0.6) curY = tgtY
  place(curX, curY)
  raf = requestAnimationFrame(tick)
}

/* 开始拖动：传 dragstart 的指针位置，卡片就在指针边上原地长出，不从别处飞过来 */
/** @param {GhostTrack} track @param {number} x @param {number} y */
export function beginDragGhost(track, x, y) {
  if (typeof document === 'undefined') return
  endDragGhost(true)

  el = build(track)
  document.body.appendChild(el)

  const [cx, cy] = clampTarget((x ?? 0) + OFF_X, (y ?? 0) + OFF_Y)
  tgtX = curX = cx
  tgtY = curY = cy
  place(cx, cy)

  alive = true
  lastT = 0
  raf = requestAnimationFrame(tick)
  // 下一帧再加 is-in，保证 scale/opacity 的过渡真的从起点跑起来
  requestAnimationFrame(() => {
    if (el) el.classList.add('is-in')
  })
}

/** @param {number} x @param {number} y */
export function moveDragGhost(x, y) {
  if (!alive || !el) return
  const [cx, cy] = clampTarget(x + OFF_X, y + OFF_Y)
  tgtX = cx
  tgtY = cy
}

export function endDragGhost(immediate = false) {
  const node = el
  alive = false
  el = null
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
  }
  lastT = 0
  // 源行淡影可能因中断（切窗口 / Esc）没等到 dragend，这里统一收干净
  document.querySelectorAll('.track-row.is-dragging').forEach((n) => n.classList.remove('is-dragging'))
  if (!node) return
  if (immediate) {
    node.remove()
    return
  }
  node.classList.remove('is-in')
  setTimeout(() => node.remove(), 200)
}

/* 关掉平台缩略图：1×1 全透明画布，平台画不出来任何东西 */
/** @param {DataTransfer} dataTransfer */
export function hideNativeDragImage(dataTransfer) {
  if (!dataTransfer || typeof document === 'undefined') return
  try {
    const c = document.createElement('canvas')
    c.width = 1
    c.height = 1
    dataTransfer.setDragImage(c, 0, 0)
  } catch {
    /* 某些环境不支持 canvas 作 drag image，退回系统缩略图，不影响功能 */
  }
}

export function installDragGhost() {
  if (typeof document === 'undefined' || installed) return
  installed = true
  /** @param {DragEvent} e */
  const onDrag = (e) => {
    if (alive) moveDragGhost(e.clientX, e.clientY)
  }
  const onEnd = () => endDragGhost()
  const onBlur = () => {
    if (alive) endDragGhost()
  }
  // drag 在源元素上持续派发，capture 到 document 拿坐标最稳
  document.addEventListener('drag', onDrag, true)
  document.addEventListener('dragend', onEnd, true)
  document.addEventListener('drop', onEnd, true)
  // 拖动被系统打断（切窗口、Esc）时 dragend 不一定来，兜一层
  window.addEventListener('blur', onBlur)
  // 返回卸载，避免 HMR 叠加 document 监听
  return () => {
    document.removeEventListener('drag', onDrag, true)
    document.removeEventListener('dragend', onEnd, true)
    document.removeEventListener('drop', onEnd, true)
    window.removeEventListener('blur', onBlur)
    installed = false
    endDragGhost(true)
  }
}
