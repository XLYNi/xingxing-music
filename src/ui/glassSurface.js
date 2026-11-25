/* 液态玻璃：真实 backdrop 折射的通用落点
 *
 * 只做一件事 —— 给某个元素装上「贴边弯折」：
 *   · 折射源 = 该元素背后真实的页面像素（内容 + 壁纸），不截任何纹理；
 *   · 位移图按元素的实际尺寸和 border-radius 用圆角矩形 SDF 实时生成，
 *     中间恒为 0（内容在中间完全原样），只有贴边一圈被弯；
 *   · 本体只做位移、不做 blur；功能层浮层按 iOS regular glass 另加"扩散"一层
 *     （diffuse 10–14px，见 applyGlass 里 blur() url() 的顺序：先模糊后位移）。
 *     —— 旧注释写的"全程没有 blur"是阶段 1 的遗留，已不成立（2026-11-25 纠偏）。
 *
 * 2026-02 审查修复：
 *   1) 位移图按「长边 ≤ MAP_MAX_SIDE」降采样生成，再靠 preserveAspectRatio="none"
 *      拉回元素尺寸 —— 位移场本身是平滑的，不需要逐 CSS 像素算，窗口缩放不再卡；
 *   2) 尺寸变化合并到一次 rAF + 120ms 去抖，拖窗口时不会每帧重算；
 *   3) 新增 disposeGlassAll / 供 glassSurfaces 的元素回收，杜绝 filter 泄漏。
 *
 * 关于嵌套：实测（427-nestest / 428-nest-zoom）Chromium 里玻璃套玻璃
 * 是生效的 —— 面板内的胶囊再做 backdrop-filter，照样能弯折面板背后的
 * 壁纸与内容，因此 B 层（胶囊 / 分段 / 选中行 / 卡片）也走这个函数，
 * 只是把 band 和 strength 调小，避免双重弯折叠得太狠。
 */

import { sdFromQ, cornerWeight, powerFor } from './shapeSDF'

const DEFS_ID = 'liquid-glass-defs'
// 位移图的长边像素基准。位移场平滑，320 已远超肉眼需要。
// 图尺寸只由「宽高比」决定（长边固定、短边按比例、短边下限 24），与元素实际像素无关 ——
// 这是「同形状不同尺寸共用一张图」的前提。
const MAP_LONG_SIDE = 320
// 尺寸变化去抖
const REBUILD_DELAY = 120
const FADE_TABLE = (() => {
  const n = 256
  const a = new Float32Array(n + 1)
  for (let i = 0; i <= n; i++) { const t = i / n; a[i] = Math.pow(1 - Math.pow(t, 0.30), 2) }
  return a
})()

function ensureDefs() {
  let svg = document.getElementById(DEFS_ID)
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.id = DEFS_ID
    svg.setAttribute('width', '0')
    svg.setAttribute('height', '0')
    svg.setAttribute('aria-hidden', 'true')
    svg.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none'
    svg.innerHTML = '<defs></defs>'
    document.body.appendChild(svg)
  }
  return svg.querySelector('defs')
}

/* 形状口径全部在 ./shapeSDF（SDF、角部权重、指数选择）。
   这里不再自带一份 —— 之前 SSR 轮廓用 CSS r38、位移场按 r36 算，角上留了一圈缝，
   就是"三份真值各写各的"直接后果。 */
function buildMap(w, h, radius, band, strength, outward, curve, power) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  const img = ctx.createImageData(w, h)
  const data = img.data
  const cx = w / 2
  const cy = h / 2
  const hw = cx - 0.5
  const hh = cy - 0.5
  const k = power && power > 2 ? power : 2
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - cx
      const py = y + 0.5 - cy
      const qx = Math.abs(px) - (hw - radius)
      const qy = Math.abs(py) - (hh - radius)
      const d = sdFromQ(qx, qy, radius, k)
      const t = Math.min(Math.max(-d / band, 0), 1)
      // curve 未指定时用 08 包的口径（(1 - t^0.30)^2，边缘带铺得宽）；
      // 指定 curve 时用 01 包的口径（(1 - t)^curve，只在贴边几像素内塌下去）。
      const fade = curve == null ? FADE_TABLE[(t * 256) | 0] : Math.pow(1 - t, curve)
      // 角部聚焦：k>2 时角上额外 +32%，边中段不变
      const cw = k > 2 ? cornerWeight(qx, qy, radius) : 0
      const mag = fade * (1 + 0.32 * cw)
      const len = Math.sqrt(px * px + py * py) || 1
      // 朝外采样：边缘带把「面板外」的背景折进来（真玻璃的边缘成像）。
      // 朝内采样只会把面板内部压缩，面板内部没内容，看起来就只剩一圈白线。
      const sgn = outward ? 1 : -1
      const dx = sgn * (px / len) * mag * strength
      const dy = sgn * (py / len) * mag * strength
      const o = (y * w + x) * 4
      data[o] = 128 + (dx / (2 * strength)) * 255
      data[o + 1] = 128 + (dy / (2 * strength)) * 255
      data[o + 2] = 0
      data[o + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return c.toDataURL('image/png')
}

/* 位移图缓存（2026-11 修复）
 *
 * 位移图只由「降采样尺寸 + 圆角 + band + strength + curve」决定，跟元素是哪一个无关。
 * 落雪聚合页一屏 29 张 .entry-card + 29 个 .entry-cover，尺寸几乎全同，改之前是
 * 58 次 buildMap 排在同一帧里（每次 360×360 双循环 + toDataURL 的 PNG 编码，
 * 编码还会触发 GPU 读回）—— 实测切页时单帧 209ms，其中 FireAnimationFrame 203ms、
 * ReadbackImagePixels 72ms/54 次，图片解码一共只有 1ms。
 * 同 key 复用同一份 dataURL 后，一屏只需要算「不同尺寸的几个」。
 * 用 Map 的插入顺序当 LRU：命中即移到队尾，超上限淘汰队首。 */
const mapCache = new Map()
const MAP_CACHE_MAX = 64

function buildMapCached(key, w, h, radius, band, strength, outward, curve, power) {
  const hit = mapCache.get(key)
  if (hit) {
    mapCache.delete(key)
    mapCache.set(key, hit)
    return hit
  }
  const map = buildMap(w, h, radius, band, strength, outward, curve, power)
  mapCache.set(key, map)
  if (mapCache.size > MAP_CACHE_MAX) mapCache.delete(mapCache.keys().next().value)
  return map
}

export function mapCacheSize() {
  return mapCache.size
}

const registry = new Map()

/* filter 也在同 key 之间共用（2026-11 修复）
 *
 * 位移图早就在缓存了，但 filter 元素之前是「一个面建一个」：落雪聚合页 29 张卡 +
 * 29 个封面 = 58 个 filter，每次切回这页都要重新 createElementNS + 写属性 + 重新
 * 建立背景采样层 —— 这就是「每次点落雪都顿一下」里那 12–30ms 的固定开销。
 *
 * 同尺寸、同 band/strength/outward/curve 的面，用的 filter 内容其实一模一样
 * （userSpaceOnUse 的 width/height 也相同），完全可以共用。共用之后：
 *   · 首次进入只建 2–4 个（卡的尺寸 + 封面的尺寸）；
 *   · 切回时命中缓存，一个都不建；
 *   · <defs> 挂在 body 上，不随页面切换销毁。
 * 引用计数归零时不立刻删，留给下次复用；缓存超上限才回收 refs 为 0 的那些。 */
const filterCache = new Map()
let filterSeq = 0
const FILTER_CACHE_MAX = 48

function acquireFilter(defs, key, w, h, strength, map, chroma = 0) {
  const hit = filterCache.get(key)
  if (hit) { hit.refs++; return hit }
  const id = 'lgf' + (++filterSeq)
  const filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
  filter.setAttribute('id', id)
  filter.setAttribute('color-interpolation-filters', 'sRGB')
  filter.setAttribute('x', '0')
  filter.setAttribute('y', '0')
  filter.setAttribute('filterUnits', 'userSpaceOnUse')
  filter.setAttribute('width', String(w))
  filter.setAttribute('height', String(h))
  if (chroma > 0) {
    /* 色散（V3「色散 RGB」）：三份采样，通道位移量不同 —— 折射率随波长变，
       R 弯得最少、B 弯得最多。每份再用 feColorMatrix 只留一个通道，两次 screen 叠回。
       代价就是当初算的那笔：每块玻璃多两趟全尺寸采样。所以不给会动的件开 ——
       opts.chroma 由白名单显式给：只有 .ctx-menu 带 0.35，其余全部 0。 */
    const s0 = strength * 2
    const step = chroma * 2
    filter.innerHTML =
      '<feImage result="map" preserveAspectRatio="none"/>' +
      `<feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G" scale="${s0}" result="dR"/>` +
      '<feColorMatrix in="dR" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="chR"/>' +
      `<feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G" scale="${s0 + step}" result="dG"/>` +
      '<feColorMatrix in="dG" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="chG"/>' +
      `<feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G" scale="${s0 + step * 2}" result="dB"/>` +
      '<feColorMatrix in="dB" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="chB"/>' +
      '<feBlend in="chR" in2="chG" mode="screen" result="rg"/>' +
      '<feBlend in="rg" in2="chB" mode="screen"/>'
  } else {
    filter.innerHTML = '<feImage result="map" preserveAspectRatio="none"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G"/>'
    filter.querySelector('feDisplacementMap').setAttribute('scale', String(strength * 2))
  }
  const feImage = filter.querySelector('feImage')
  feImage.setAttribute('href', map)
  feImage.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', map)
  feImage.setAttribute('x', '0')
  feImage.setAttribute('y', '0')
  feImage.setAttribute('width', String(w))
  feImage.setAttribute('height', String(h))
  defs.appendChild(filter)
  const rec = { filter, id, refs: 1 }
  filterCache.set(key, rec)
  while (filterCache.size > FILTER_CACHE_MAX) {
    let dropped = false
    for (const [k, r] of filterCache) {
      if (r.refs <= 0) { r.filter.remove(); filterCache.delete(k); dropped = true; break }
    }
    if (!dropped) break
  }
  return rec
}

/* pre：由调用方（glassSurfaces 的批量扫描）预先量好的几何。
   不传时自己量 —— 每个面内部「读 rect → 写 style」交替，会逼浏览器每面重排一次；
   一屏几十个面时这些强制布局往返就是长任务的主成分。批量扫描时先一次性读完全部，
   再把 pre 传进来，写入阶段就没有读了。 */
export function applyGlass(el, opts = {}, pre = null) {
  if (!el) return () => {}
  const defs = ensureDefs()

  let lastKey = ''
  let held = null
  let debounceTimer = 0
  let rafId = 0
  let disposed = false

  const build = () => {
    rafId = 0
    if (disposed || !el.isConnected) return
    /* 应用内「降低透明度」：材质退化为实色，不再折射/透出背后内容。
       背景色由 CSS 的 html[data-transparency="solid"] 规则接管，这里只负责撤掉滤镜。 */
    if (document.documentElement.getAttribute('data-transparency') === 'solid') {
      el.style.setProperty('backdrop-filter', 'none', 'important')
      el.style.setProperty('-webkit-backdrop-filter', 'none', 'important')
      el.removeAttribute('data-glass')
      if (held) { held.refs--; held = null }
      lastKey = ''
      return
    }
    let w, h, cssRadius
    /* pre 是扫描时一次性量的几何，但扫描可能发生在元素还没完成布局的那一帧（刚插入的
       卡片、图片未就位、容器 display 刚切换），此时 pre 是 0×0。若无条件信任它，下面
       `w < 4` 会直接返回，而这个元素已经进了 registry，之后只能靠 ResizeObserver 重试 ——
       偏偏每次重试还带着同一个 0×0 的 pre，于是永远挂不上。所以 pre 不可用时回落到实测。 */
    if (pre && pre.w >= 4 && pre.h >= 4) {
      w = pre.w
      h = pre.h
      cssRadius = pre.radius
    } else {
      const r = el.getBoundingClientRect()
      w = Math.round(r.width)
      h = Math.round(r.height)
      cssRadius = opts.radius ?? (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0)
    }
    if (w < 4 || h < 4) return
    if (opts.radius != null) cssRadius = opts.radius
    const radius = Math.min(cssRadius, Math.min(w, h) / 2)
    const minDim = Math.min(w, h)
    const band = opts.band ?? Math.min(Math.max(minDim * 0.45, 18), 72)
    /* 上限 48.5 → feDisplacementMap scale = strength*2 = 97。
       V6 原作的口径就是「边缘宽度 34–36 / 折射强度 33 / scale 97」：
       他把位移图烘在 97 的放大档上，我们的图是按 -1..1 归一化、靠 scale 折回去的，
       换算下来 97 = 48.5×2。差这 1 肉眼看不出来，但口径要对齐，否则以后核参数永远对不上。 */
    const strength = opts.strength ?? Math.min(Math.max(band * 0.85, 12), 48.5)
    /* 色散（V3 第二层「RGB 三个通道各偏一点」）—— 按用户口径「到时候看」，这里只留参数位。
       真要做得在 filter 里放三次 feDisplacementMap（R/G/B 各一个 scale，V3 口径的通道差
       是 0.35px 量级），再 feBlend 合成；每块玻璃多两趟全尺寸采样，5 块时 38fps 那条红线
       就压不住。所以现在只保证「chroma 变化会让 filter 重建」，渲染分支不接。 */
    /* 默认按扩散分档：只有浮层（diffuse ≥ 10）开 0.35，播放条/胶囊/内容卡一律 0 ——
       色散是"静态大玻璃"才看得见的东西，给每帧动的件开会直接吃掉帧。 */
    const chroma = opts.chroma || 0
    /* 指数与 CSS 轮廓同源：有 corner-shape: squircle 的面就是 3，胶囊自动退回圆弧 2。
       opts.squircle 仍可显式覆盖（探针 / 调试）。 */
    const power = powerFor(radius, minDim, opts.squircle)

    /* key 分两级（R1）
       · 位移图：只由「宽高比 + 相对半径 + 相对带宽 + strength / outward / curve / 指数」决定，
         与实际像素尺寸无关。同形状不同尺寸（一屏 29 张卡的常见情形）共用一张图，
         PNG 编码与 GPU 读回各只做一次。
       · filter：绑死 userSpaceOnUse 的 width/height，必须带实际尺寸，不能跨尺寸共用。 */
    const ar = Math.max(w, h) / minDim
    const mapKey = `ar${ar.toFixed(3)}r${(radius / minDim).toFixed(4)}b${(band / minDim).toFixed(4)}s${strength}o${opts.outward === true ? 1 : 0}c${opts.curve ?? '-'}q${power}`
    const filterKey = `${mapKey}c${chroma}w${w}h${h}`
    if (filterKey === lastKey) return
    lastKey = filterKey

    // 长边固定 MAP_LONG_SIDE，短边 = 长边 / 宽高比（下限 24）；
    // feImage preserveAspectRatio="none" 再拉回元素尺寸。
    const mw = Math.max(24, Math.round(w >= h ? MAP_LONG_SIDE : MAP_LONG_SIDE / ar))
    const mh = Math.max(24, Math.round(w >= h ? MAP_LONG_SIDE / ar : MAP_LONG_SIDE))
    const mapScale = MAP_LONG_SIDE / Math.max(w, h)
    const map = buildMapCached(mapKey, mw, mh, radius * mapScale, Math.max(2, band * mapScale), strength, opts.outward === true, opts.curve, power)

    if (held) { held.refs--; held = null }
    held = acquireFilter(defs, filterKey, w, h, strength, map, chroma)

    /* 扩散 + 折射（阶段 3）
       iOS 的 regular glass 是两层：先用扩散把背后复杂内容柔化，再用折射弯边缘。
       这里用 filter 函数链实现：blur() 在前、url() 在后 —— 先模糊 backdrop，
       再把模糊后的画面做位移，顺序不能反（反了会把折射边缘糊掉）。
       diffuse 只给功能层用；内容层不传，保持 0。 */
    const diffuse = opts.diffuse ?? 0
    const fn = diffuse > 0
      ? `blur(${diffuse}px) url(#${held.id})`
      : `url(#${held.id})`
    el.style.setProperty('backdrop-filter', fn, 'important')
    el.style.setProperty('-webkit-backdrop-filter', fn, 'important')
    el.setAttribute('data-glass', 'svg')
  }

  const schedule = () => {
    if (disposed) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = 0
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(build)
    }, REBUILD_DELAY)
  }

  build()
  const ro = new ResizeObserver(schedule)
  ro.observe(el)

  const dispose = () => {
    if (disposed) return
    disposed = true
    if (debounceTimer) clearTimeout(debounceTimer)
    if (rafId) cancelAnimationFrame(rafId)
    ro.disconnect()
    // filter 归缓存共用，这里只减计数，不 remove（别的面可能还引用着同一份）
    if (held) { held.refs--; held = null }
    el.style.removeProperty('backdrop-filter')
    el.style.removeProperty('-webkit-backdrop-filter')
    el.removeAttribute('data-glass')
    registry.delete(el)
  }

  registry.set(el, { dispose, rebuild: () => { lastKey = ''; build() } })
  return dispose
}

/* 切换「降低透明度」后需要把所有已挂载的面重算一次：
   实心态要撤滤镜，回到标准态要重新构图并挂回折射。 */
export function rebuildGlass() {
  for (const [, v] of registry) { try { v.rebuild?.() } catch (_) {} }
}

export function disposeGlass(el) {
  registry.get(el)?.dispose()
}

/* 元素被移除时兜底回收：给扫描器用，避免 filter 及其 base64 位移图长期堆积 */
export function disposeGlassTree(root) {
  if (!root || root.nodeType !== 1) return 0
  let n = 0
  if (registry.has(root)) { disposeGlass(root); n++ }
  if (root.querySelectorAll) {
    for (const el of root.querySelectorAll('[data-glass]')) {
      if (registry.has(el)) { disposeGlass(el); n++ }
    }
  }
  return n
}

export function glassCount() {
  return registry.size
}
