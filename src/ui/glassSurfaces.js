import { applyGlass, disposeGlassTree } from './glassSurface'

/* 功能层白名单（阶段 2：按 iOS Liquid Glass 规范收窄）
   ------------------------------------------------------------
   规范依据（HIG《材质》/《采用 Liquid Glass》）：
   1. 玻璃只用于浮在内容之上的"功能层"，内容层禁止使用；
   2. 禁止玻璃叠玻璃——叠起来会丢层级，变成视觉噪音。
   3. **一个画面里同时成像的折射件 ≤ 5 块**（V3 实测红线：超了手机上掉到 38fps）。
   因此这里只保留两类：
   - 独立浮层：右键菜单、播放设置（就地 morph 的常规型玻璃）；
   - 面板内的功能性控件：导航胶囊面、分段控件面、播放条芯片。
   内容卡片（entry / lx / chart / scenario / cover / set-row / account /
   track-row）全部移出：它们属于内容层，改用 design/content-layer.css
   的标准材质，不再挂位移折射。

   `.login-modal` 本轮移出（2026-11-24，折射件 6 → 5）：
   它永远长在 `.modal-mask` 里，而那层遮罩本身已经 `blur(12px) saturate(112%)` 铺满全屏。
   V6 讲得很直白 ——「背景虚化之后几乎看不出折射，要清晰、有直线的背景线才弯得明显」。
   在一个已经糊掉的全屏层上再挂 feDisplacementMap，付的是整块 380×420 的滤镜开销，
   换到的却是零可见收益；去看 5 块上限时它就是第一个该出列的。
   它的玻璃质感由 CSS 接手：rgba(255,255,255,.10) 膜 + 遮罩的 12px 柔化 + 1px 内描边。 */
const SURFACES = [
  // 独立浮层：常规型玻璃，正常强度
  // diffuse：iOS 的 regular glass 是"扩散 + 折射"两层，独立浮层底下是活内容（正文、封面），
  // 只做位移不做模糊会让底下的字"扭着透出来"。这里按尺寸给 10–14px 的扩散。
  // squircle 不再逐件手写：默认 SQUIRCLE_K（与 CSS `corner-shape: squircle` 同一条曲线），
  // 胶囊形由 powerFor 自动退回圆弧。原来这里写 3.2，CSS 侧却是圆弧轮廓 —— 两边对不上。
  { sel: '.ctx-menu', diffuse: 10, chroma: 0.35 },
  { sel: '.player-settings-pop', diffuse: 14 },
  /* `.stage-sheet` 不挂位移折射：整屏浮层是一条巨大的面，折射参数没意义，而且
     位移图会把底下的字**平移**着透出来（0.94 的白里能看见"本地曲库"）。
     它现在走"磨砂"：CSS 里 blur + 白色薄涂层，底下页面化成一片柔雾。 */
  // 面板内的功能性控件：小幅折射，避免双重弯折
  { sel: '.nav-pill-face', band: 26, strength: 35, curve: 3 },
  { sel: '.seg-liquid-face', band: 18, strength: 16 },
  { sel: '.pl-chip', band: 14, strength: 10 },
]

let installed = false
let pending = 0
/* 每帧最多挂几个面。落雪聚合页一次铺开 29 张卡 + 29 个封面，全部挤在同一帧里挂折射，
   实测那一帧 121ms（scan 的 JS 已压到 48ms，剩下的耗在 GPU 侧：几十个 feDisplacementMap
   同时首次上屏）。拆成一帧 4 个之后，单帧只多渲染几个滤镜层，卡片逐批弯起边缘 ——
   100ms 内全部就位，肉眼是一层层贴上去，不是卡一下。 */
const BATCH = 4
let queue = []
let cursor = 0
let pumpRaf = 0

/* 待挂集：observer 只把"新增子树里命中的元素"和"class 变了的元素"记进来，
   不再每次都跑 14 遍 document.querySelectorAll（落雪页 719 节点 × 14）。
   几何变化不靠这里——每个已挂的面都有自己的 ResizeObserver。 */
let dirtyTargets = []
let needFullScan = true

function collect(node) {
  if (!node || node.nodeType !== 1) return
  for (const s of SURFACES) {
    const opts = { band: s.band, strength: s.strength, curve: s.curve, diffuse: s.diffuse, chroma: s.chroma }
    if (node.matches?.(s.sel)) dirtyTargets.push({ el: node, opts })
    if (node.firstElementChild) {
      for (const el of node.querySelectorAll(s.sel)) dirtyTargets.push({ el, opts })
    }
  }
}

function pump() {
  pumpRaf = 0
  if (!queue.length || cursor >= queue.length) { queue = []; cursor = 0; return }
  const end = Math.min(cursor + BATCH, queue.length)
  /* 只写不读：几何在 scan 里已经一次性量好，这里绝不调 getBoundingClientRect，
     否则每一批都会再触发一次整页布局（落雪页 719 个节点，一批一次就是 8 次）。 */
  for (; cursor < end; cursor++) {
    const { el, opts, geo } = queue[cursor]
    applyGlass(el, opts, geo)
  }
  if (cursor < queue.length) pumpRaf = requestAnimationFrame(pump)
  else { queue = []; cursor = 0 }
}

function scan() {
  pending = 0
  /* 上一轮 pump 还没画完的尾巴必须接着画。脏集模式下 scan 会被频繁触发（图片加载完改
     class、列表补渲染等），每次清空 queue 都会把"已经排队但还没挂"的面丢掉 —— 落雪页
     29 张卡正是因此只挂上 8 张（改前的全量重扫会顺手把它们补回来，现在补不回来了）。 */
  const rest = queue.length > cursor ? queue.slice(cursor) : []
  if (pumpRaf) { cancelAnimationFrame(pumpRaf); pumpRaf = 0 }
  const targets = []
  const seen = new Set()
  const push = (el, opts) => {
    if (!el || !el.isConnected || el.dataset.glass === 'svg' || seen.has(el)) return
    seen.add(el)
    targets.push({ el, opts })
  }
  if (needFullScan) {
    // 首帧/首次安装：整页扫一遍，把已存在的面全部拾起来
    needFullScan = false
    for (const s of SURFACES) {
      const opts = { band: s.band, strength: s.strength, curve: s.curve, diffuse: s.diffuse, chroma: s.chroma }
      for (const el of document.querySelectorAll(s.sel)) push(el, opts)
    }
  } else {
    // 之后只处理脏集合：新增子树里命中的 + class 变了的
    for (const d of dirtyTargets) push(d.el, d.opts)
  }
  dirtyTargets = []
  if (!targets.length) {
    // 没有新目标，但可能还有没画完的尾巴
    queue = rest
    cursor = 0
    if (queue.length) pump()
    return
  }
  /* 几何一次性读完（只触发一次布局）；写入交给 pump 分批做，
     避免几十个 feDisplacementMap 同时首次上屏把某一帧顶到 120ms+。 */
  const geos = targets.map(({ el }) => {
    const r = el.getBoundingClientRect()
    return { w: Math.round(r.width), h: Math.round(r.height), radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 }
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
  requestAnimationFrame(scan)

  const mo = new MutationObserver((records) => {
    let needScan = false
    for (const r of records) {
      // 节点被移除：立刻回收它的位移图与 ResizeObserver，否则 filter 会一直堆在 <defs> 里
      if (r.removedNodes && r.removedNodes.length) {
        for (const n of r.removedNodes) disposeGlassTree(n)
      }
      if (r.addedNodes.length) {
        for (const n of r.addedNodes) collect(n)
        needScan = true
      }
      // 列表选中行之类是靠 class 切换的：只把变化的那一个元素记进来
      else if (r.type === 'attributes') {
        collect(r.target)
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
}
