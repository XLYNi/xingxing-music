import { applyGlass, disposeGlassTree } from './glassSurface'

/*
 * 功能层白名单
 * ------------------------------------------------------------
 * 规范依据（HIG《材质》/《采用 Liquid Glass》）：
 * 1. 玻璃只用于浮在内容之上的功能层，内容层禁用；
 * 2. 禁止玻璃叠玻璃，叠起来会丢失层级、变成视觉噪音；
 * 3. 同一画面同时成像的折射件不超过 5 块（实测超出后移动端掉到 38fps）。
 *
 * 因此只保留两类：
 * - 独立浮层：右键菜单、播放设置（就地 morph 的常规玻璃）；
 * - 面板内的功能控件：导航胶囊面、分段控件面、播放条芯片。
 *
 * 内容卡片（entry / lx / chart / scenario / cover / set-row / account /
 * track-row）全部移出：它们属于内容层，改用 design/content-layer.css 的
 * 标准材质，不挂位移折射。
 *
 * .login-modal 不挂折射：它始终位于 .modal-mask 内，而遮罩本身已有
 * blur(12px) saturate(112%) 铺满全屏。背景充分虚化后几乎看不出折射，
 * feDisplacementMap 却要承担整块 380×420 的滤镜开销，收益接近零。
 * 它的玻璃质感由 CSS 接手：rgba(255,255,255,.10) 膜 + 遮罩的 12px 柔化
 * + 1px 内描边。
 */
const SURFACES = [
  // 独立浮层：常规型玻璃，正常强度
  // diffuse：iOS 的 regular glass 是"扩散 + 折射"两层，独立浮层底下是活内容（正文、封面），只做位移不做模糊会让底下的字"扭着透出来"。这里按尺寸给 10–20px 的扩散。
  // 默认 SQUIRCLE_K 与 CSS `corner-shape: squircle` 使用同一条曲线，
  // 胶囊形由 powerFor 自动退回圆弧，形状参数只在此维护。
  { sel: '.ctx-menu', diffuse: 10, chroma: 0.35, priority: 100 },
  // 播放设置使用磨砂面板：20px 扩散配 .62 的薄着色层，背景只留柔雾，而非实色白卡。
  { sel: '.player-settings-pop', diffuse: 20, priority: 90 },
  /*
   * 侧栏和播放条一样由 <Glass> 手动挂载；必须进 keep 白名单，否则路由切换触发的
   * 扫描会把它当成“额外面”回收，侧栏就只剩一层静态底色。它是常驻功能层，优先级排在浮层之后、其余控件之前。
   */
  { sel: '.side-nav', diffuse: 1.2, priority: 95 },
  /*
   * `.stage-sheet` 不挂位移折射：整屏浮层是一条巨大的面，折射参数没意义，而且
   * 位移图会把底下的字**平移**着透出来（0.94 的白里能看见"本地曲库"）。它现在走"磨砂"：CSS 里 blur + 白色薄涂层，底下页面化成一片柔雾。
   */
  // 面板内的功能性控件：导航胶囊面、分段控件面、播放条芯片。
  { sel: '.nav-pill-face', band: 30, strength: 42, curve: 3, chroma: 0.18, priority: 80 },
  { sel: '.seg-liquid-face', band: 18, strength: 16, priority: 70 },
  /*
   * 控制栏由 PlayerBar 里的 <Glass> 手动挂载；这里必须把它纳入 keep 白名单，否则扫描器按“5 块折射件”回收时会把 .playerbar 当额外面 dispose 掉，只剩 Glass
   * 的边缘高光环（rim 还在，但 data-glass / backdrop-filter 已经没了）。收录后扫描器只负责保留（已有 data-glass="svg" 的不会重复 apply）。
   */
  { sel: '.playerbar', diffuse: 0, priority: 85 },
  { sel: '.pl-chip', band: 14, strength: 10, priority: 60 },
]

let installed = false
let pending = 0
/*
 * 每帧最多挂几个面。落雪聚合页一次铺开 29 张卡 + 29 个封面，全部挤在同一帧里挂折射，实测那一帧 121ms（scan 的 JS 已压到 48ms，剩下的耗在 GPU 侧：几十个
 * feDisplacementMap
 * 同时首次上屏）。拆成一帧 4 个之后，单帧只多渲染几个滤镜层，卡片逐批弯起边缘 ——
 * 100ms 内全部就位，肉眼是一层层贴上去，不是卡一下。
 */
const BATCH = 4
/** @typedef {{ radius?: number, band?: number, strength?: number, outward?: boolean, curve?: number, chroma?: number, squircle?: number, diffuse?: number, priority?: number }} SurfaceOpts */
/** @typedef {{ w: number, h: number, radius: number }} SurfaceGeo */
/** @type {Array<{ el: HTMLElement, opts: SurfaceOpts, geo: SurfaceGeo }>} */
let queue = []
let cursor = 0
let pumpRaf = 0

/*
 * 按压会给行加 is-down / is-press-fx，body 级 observer 如果照单全收，每次按一下都会跑一轮扫描。只有"可能成为玻璃面"的 class 变化才值得看。控制栏也会切
 * is-playing 等 class；漏掉 playerbar 会让 observer 把控制栏玻璃当
 * "摘掉玻璃 class" 回收，退回只有 rim 的膜。
 */
const SURFACE_CLASS =
  /(?:^|\s)(ctx-menu|player-settings-pop|nav-pill-face|side-nav|seg-liquid-face|playerbar|pl-chip)(?:\s|$)/
/** @param {HTMLElement} el */
const hasSurfaceClass = (el) => typeof el?.className === 'string' && SURFACE_CLASS.test(el.className)

/* 新增子树里是否出现"可能成为玻璃面"的元素。observer 只拿它当过滤条件，不再把元素塞进一个只写不读的数组：命中就排一次全量 scan，没命中（纯文本/普通卡片）就不打扰折射件。 */
/** @param {Node | null} node */
function hasSurface(node) {
  if (!node || node.nodeType !== 1) return false
  const el = /** @type {Element} */ (node)
  for (const s of SURFACES) {
    if (el.matches?.(s.sel)) return true
    if (el.firstElementChild && el.querySelector(s.sel)) return true
  }
  return false
}

function pump() {
  pumpRaf = 0
  if (!queue.length || cursor >= queue.length) {
    queue = []
    cursor = 0
    return
  }
  const end = Math.min(cursor + BATCH, queue.length)
  /* 只写不读：几何在 scan 里已经一次性量好，这里绝不调 getBoundingClientRect，否则每一批都会再触发一次整页布局（落雪页 719 个节点，一批一次就是 8 次）。 */
  for (; cursor < end; cursor++) {
    const { el, opts, geo } = queue[cursor]
    applyGlass(el, opts, geo)
  }
  if (cursor < queue.length) pumpRaf = requestAnimationFrame(pump)
  else {
    queue = []
    cursor = 0
  }
}

/*
 * 一个画面同时成像的折射件 ≤ 5。这里不再"扫到就挂"，而是每次结构变化后
 * 按优先级取前 5 块：浮层（右键菜单/播放设置）优先，其次是导航侧栏、分段控件、
 * 芯片。超出的旧面主动 dispose，等名额空出来再补挂。这样不依赖各页面自觉。
 */
const MAX_REFRACTIVE = 5

/*
 * 舞台打开时整页被一块 38px 磨砂盖住，下层侧栏/播放条的折射再怎么算都看不见，但每帧仍要付 backdrop-filter 的合成钱。glassSurface 把滤镜写成 inline
 * !important，纯 CSS 盖不掉，所以这里在扫描源头停掉：既不新建面，也不让 observer 反复重挂。舞台自身的磨砂是 CSS 规则，不经过这里，不会被误伤。
 */
let chromeSuspended = false

/** @param {boolean} flag */
export function setChromeGlassSuspended(flag) {
  const next = !!flag
  if (chromeSuspended === next) return
  chromeSuspended = next
  if (next) {
    if (pumpRaf) {
      cancelAnimationFrame(pumpRaf)
      pumpRaf = 0
    }
    queue = []
    cursor = 0
    for (const el of document.querySelectorAll('[data-glass="svg"]')) disposeGlassTree(el)
    return
  }
  scan()
}

function scan() {
  pending = 0
  if (chromeSuspended) return

  const candidates = []
  const seen = new Set()
  let order = 0
  for (const s of SURFACES) {
    const opts = { band: s.band, strength: s.strength, curve: s.curve, diffuse: s.diffuse, chroma: s.chroma }
    for (const el of document.querySelectorAll(s.sel)) {
      if (!el.isConnected || seen.has(el)) continue
      seen.add(el)
      candidates.push({
        el: /** @type {HTMLElement} */ (el),
        opts,
        priority: s.priority || 0,
        order: order++,
      })
    }
  }
  // 优先级相同按文档顺序，避免每次扫描顺序抖动导致反复换面
  candidates.sort((a, b) => b.priority - a.priority || a.order - b.order)
  const keep = new Set(candidates.slice(0, MAX_REFRACTIVE).map((c) => c.el))

  // 名额外的既有折射面立刻回收；它们会回到 CSS 静态材质，不是消失
  for (const el of document.querySelectorAll('[data-glass="svg"]')) {
    if (!keep.has(/** @type {HTMLElement} */ (el))) disposeGlassTree(el)
  }

  // 上一轮还没画完的尾巴只保留仍在预算内的
  const rest = queue.length > cursor ? queue.slice(cursor).filter((q) => keep.has(q.el)) : []
  if (pumpRaf) {
    cancelAnimationFrame(pumpRaf)
    pumpRaf = 0
  }

  const targets = candidates
    .slice(0, MAX_REFRACTIVE)
    .filter((c) => c.el.dataset.glass !== 'svg' && !rest.some((q) => q.el === c.el))
  if (!rest.length && !targets.length) {
    queue = []
    cursor = 0
    return
  }
  /* 几何一次性读完（只触发一次布局）；写入交给 pump 分批做，避免几十个 feDisplacementMap 同时首次上屏把某一帧顶到 120ms+。 */
  const geos = targets.map(({ el }) => {
    const r = el.getBoundingClientRect()
    return {
      w: Math.round(r.width),
      h: Math.round(r.height),
      radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0,
    }
  })
  queue = rest.concat(targets.map((t, i) => ({ ...t, geo: geos[i] })))
  cursor = 0
  pump()
}

const schedule = () => {
  if (pending) return
  pending = requestAnimationFrame(scan)
}

export function installGlassSurfaces() {
  if (installed) return
  installed = true

  // 首帧后再扫一次（React 首屏内容此时已挂上）
  const firstScan = requestAnimationFrame(scan)

  const mo = new MutationObserver((records) => {
    let needScan = false
    for (const r of records) {
      // 节点被移除：立刻回收它的位移图与 ResizeObserver，否则 filter 会一直堆在 <defs> 里
      if (r.removedNodes && r.removedNodes.length) {
        for (const n of r.removedNodes) {
          const node = /** @type {HTMLElement} */ (n)
          const hadGlass = n?.nodeType === 1 && (node.dataset?.glass || node.querySelector?.('[data-glass]'))
          disposeGlassTree(n)
          // 只有真的回收了折射面才需要重扫，让名额空出来给别的面；普通文本增删不触发
          if (hadGlass) needScan = true
        }
      }
      if (r.addedNodes.length) {
        for (const n of r.addedNodes) {
          if (hasSurface(n)) {
            needScan = true
            break
          }
        }
      }
      // 列表选中行之类是靠 class 切换的：只判断变化元素是否仍可能是玻璃面
      else if (r.type === 'attributes') {
        const nowSurface = hasSurfaceClass(/** @type {HTMLElement} */ (r.target))
        // 旧的玻璃面被摘掉 class（收菜单/关设置）：把它的位移图与 ResizeObserver 一起回收
        if (!nowSurface) {
          const target = /** @type {HTMLElement} */ (r.target)
          if (target.dataset?.glass) {
            disposeGlassTree(target)
            needScan = true
          }
          continue
        }
        needScan = true
      }
    }
    if (needScan) schedule()
  })
  mo.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
  })

  // 返回幂等卸载；HMR 销毁时断开 observer、取消排队扫描并回收已有折射面，下一次安装从干净状态重新扫，不会叠加第二个 MutationObserver。
  return () => {
    mo.disconnect()
    cancelAnimationFrame(firstScan)
    if (pumpRaf) {
      cancelAnimationFrame(pumpRaf)
      pumpRaf = 0
    }
    if (pending) {
      cancelAnimationFrame(pending)
      pending = 0
    }
    queue = []
    cursor = 0
    for (const el of document.querySelectorAll('[data-glass="svg"]')) disposeGlassTree(el)
    installed = false
  }
}
