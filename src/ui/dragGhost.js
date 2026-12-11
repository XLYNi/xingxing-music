/*
 * 自绘拖拽预览（批 6 补完：把系统缩略图换成我们自己的卡片）
 * ------------------------------------------------------------
 * 原生 HTML5 拖动有两个硬限制：1. 系统缩略图由平台画，尺寸与我们 48px 的行完全不成比例（一块半透明大图，看起来像"拖着一张截图"，不像"拿起了一首歌"）；2. setDragImage 只能在
 * dragstart 里调一次，之后无法更新，做不到跟手。做法：把系统影像替换成 1×1 透明画布（等于关掉平台缩略图），用 drag / dragover 事件给出的 clientX/clientY 驱动一张 fixed 卡片。
 * 坐标以 dragover 为主：它随指针每次移动在“指针下的元素”上派发并冒泡到 document；drag 只在源元素上派发，部分内核按规范 350ms 定时器限流，单靠它会一顿一顿。
 * 位置 1:1 直接赋值，不做插值：事件本身就是逐帧级的，任何平滑都会让卡片落后指针，快速甩动时差出几十像素，手感立刻变"飘"。
 * 材质：拿起的物体保留它自己的材质（内容层实色面），只加"浮起"。所以这里不挂 backdrop-filter ——
 * 拖动时卡片会经过侧栏与播放条，再叠一层玻璃就变成我们明令禁止的"叠玻璃"。------------------------------------------------------------
 * 约定：只由 TrackRow 调用；单例；不进 React 状态，避免列表重渲染。
 */
import { thumbUrl } from '../lib/trackUtils.js'

/** @typedef {import('../types/models').Track} GhostTrack */

const W = 228
// 高度对齐真实行（48px 行 + 4px 行距）：拿起的就是那一行本身，不是另一张比例的卡片。
const H = 52
const EDGE = 8

const SOURCE_LABEL = { netease: '网易云', qishui: '汽水', qq: 'QQ' }

/** @type {HTMLDivElement | null} */
let el = null
let alive = false
let installed = false
// 指针在卡片里的落点（像素），由 dragstart 时指针在源行中的相对位置换算而来。
// 这样卡片不是“挂在指针右下角”，而是“被指针捏住”——Windows 拖桌面图标就是这个手感。
let hotX = 0
let hotY = 0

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

  // 落点语义只提示"加入"：拖到侧栏 / 空态是复制，拖到队列行是排序。
  // 排序是原地挪动，用户自己就看得见插入线，再挂一个「移动」纯属噪声。
  const flag = document.createElement('span')
  flag.className = 'drag-ghost-flag'
  flag.setAttribute('aria-hidden', 'true')
  inner.appendChild(flag)

  root.appendChild(inner)
  return root
}

/** 角标当前是否处于"加入"态 */
let flagCopy = false

/** @param {boolean} copy 松手会复制（加入队列 / 歌单）才显示角标 */
function setFlag(copy) {
  if (copy === flagCopy || !el) return
  flagCopy = copy
  const node = /** @type {HTMLElement | null} */ (el.querySelector('.drag-ghost-flag'))
  if (!node) return
  node.textContent = copy ? '加入' : ''
  node.toggleAttribute('data-on', copy)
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

/* 开始拖动：传 dragstart 的指针位置，卡片就在指针边上原地长出，不从别处飞过来。
 * grab 是指针落在源行里的相对位置（0–1）：卡片按同一个相对位置扣在指针下，
 * 也就是 Windows 拖桌面图标那种“捏在手里”的感觉——你抓的是封面，走的也是封面。 */
/**
 * @param {GhostTrack} track
 * @param {number} x
 * @param {number} y
 * @param {{ fx?: number, fy?: number }} [grab]
 */
export function beginDragGhost(track, x, y, grab) {
  if (typeof document === 'undefined') return
  endDragGhost(true)

  el = build(track)
  document.body.appendChild(el)

  hotX = clamp(grab?.fx ?? 0, 0, 1) * W
  hotY = clamp(grab?.fy ?? 0, 0, 1) * H
  const [cx, cy] = clampTarget((x ?? 0) - hotX, (y ?? 0) - hotY)
  place(cx, cy)
  flagCopy = false
  setFlag(false)

  alive = true
  // 下一帧再加 is-in，保证 scale/opacity 的过渡真的从起点跑起来
  requestAnimationFrame(() => {
    if (el) el.classList.add('is-in')
  })
}

/** @param {number} x @param {number} y */
export function moveDragGhost(x, y) {
  if (!alive || !el) return
  // 指针拖出窗口后原生拖动还在继续，但坐标会变成 0 / 负数。照常 clamp 等于把卡片
  // 按到左上角（看起来像它自己飞走了），所以窗口外的坐标直接丢弃，卡片停在最后位置。
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return
  if (x === 0 && y === 0) return
  const [cx, cy] = clampTarget(x - hotX, y - hotY)
  place(cx, cy)
}

export function endDragGhost(immediate = false) {
  const node = el
  alive = false
  el = null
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

/* 关掉平台缩略图：给 setDragImage 一个 1×1 全透明元素，平台画不出任何东西。
   别用 canvas：部分内核不认 canvas 作拖影，会静默退回「源元素快照」，
   于是一次拖动里同时出现系统快照和我们自己的卡片——看起来就是拖起来两份。 */
/** @param {DataTransfer} dataTransfer */
export function hideNativeDragImage(dataTransfer) {
  if (!dataTransfer || typeof document === 'undefined') return
  try {
    const probe = document.createElement('div')
    probe.setAttribute('aria-hidden', 'true')
    // 必须真实挂进文档：游离节点的快照在某些内核里退化成整页截图的裁剪。
    probe.style.cssText =
      'position:fixed;top:-8px;left:-8px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none'
    document.body.appendChild(probe)
    dataTransfer.setDragImage(probe, 0, 0)
    // 拖影在 dragstart 结束时就已捕获，下一帧就可以回收这个探针
    requestAnimationFrame(() => probe.remove())
  } catch {
    try {
      const c = document.createElement('canvas')
      c.width = 1
      c.height = 1
      dataTransfer.setDragImage(c, 0, 0)
    } catch {
      /* 两种都失败时保留系统缩略图：卡片照常跟手，只是多一层平台影像 */
    }
  }
}

export function installDragGhost() {
  if (typeof document === 'undefined' || installed) return
  installed = true
  /** @param {DragEvent} e */
  const onDrag = (e) => {
    if (!alive) return
    moveDragGhost(e.clientX, e.clientY)
    // dragover 里落点已经定好 dropEffect：copy = 加入（侧栏 / 空态）
    setFlag(e.dataTransfer?.dropEffect === 'copy')
  }
  const onEnd = () => endDragGhost()
  const onBlur = () => {
    if (alive) endDragGhost()
  }
  // 坐标有两条来源，缺一不可：
  // - dragover 随指针每次移动在“指针下的元素”上派发，一路冒泡到 document，是跟手的主力；
  // - drag 只在源元素上派发，部分内核按规范的 350ms 定时器限流，单靠它卡片会一顿一顿像没跟上鼠标。
  // 两者都挂 capture：源行被虚拟列表卸载后 drag 会断，dragover 仍能顶住。
  document.addEventListener('dragover', onDrag, true)
  document.addEventListener('drag', onDrag, true)
  document.addEventListener('dragend', onEnd, true)
  document.addEventListener('drop', onEnd, true)
  // 拖动被系统打断（切窗口、Esc）时 dragend 不一定来，兜一层
  window.addEventListener('blur', onBlur)
  // 返回卸载，避免 HMR 叠加 document 监听
  return () => {
    document.removeEventListener('dragover', onDrag, true)
    document.removeEventListener('drag', onDrag, true)
    document.removeEventListener('dragend', onEnd, true)
    document.removeEventListener('drop', onEnd, true)
    window.removeEventListener('blur', onBlur)
    installed = false
    endDragGhost(true)
  }
}
