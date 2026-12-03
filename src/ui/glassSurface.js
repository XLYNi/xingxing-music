/*
 * 液态玻璃：真实 backdrop 折射的通用挂载点
 *
 * 给元素装上「贴边弯折」：
 * - 折射源是该元素背后真实的页面像素（内容 + 壁纸），不截取纹理；
 * - 位移图按元素实际尺寸与 border-radius，用圆角矩形 SDF 实时生成，
 *   中间恒为 0，只有贴边一圈被弯折；
 * - 本体只做位移；功能层浮层按 iOS regular glass 另加扩散层
 *   （diffuse 10–14px，applyGlass 中先 blur 后位移）。
 *
 * 实现要点：
 * - 位移图按长边 ≤ MAP_MAX_SIDE 降采样，再用 preserveAspectRatio="none"
 *   拉回元素尺寸，位移场平滑，无需逐 CSS 像素计算；
 * - 尺寸变化合并到一次 rAF 加 120ms 去抖，拖动窗口时不会每帧重算；
 * - disposeGlassAll 供 glassSurfaces 回收元素，避免 filter 泄漏；
 * - 嵌套玻璃在 Chromium 中有效：面板内胶囊的 backdrop-filter 仍能弯折
 *   面板背后的壁纸与内容，因此 B 层（胶囊 / 分段 / 选中行 / 卡片）也复用
 *   此函数，只把 band 与 strength 调小，避免双重弯折叠得过重。
 */

import { sdFromQ, cornerWeight, powerFor } from './shapeSDF'

/** @typedef {{
 *   radius?: number,
 *   band?: number,
 *   strength?: number,
 *   outward?: boolean,
 *   curve?: number,
 *   chroma?: number,
 *   squircle?: number,
 *   diffuse?: number,
 * }} GlassOptions */
/** @typedef {{ w: number, h: number, radius: number }} GlassRect */
/** @typedef {{ dataUrl: string, bytes: number }} MapEntry */
/** @typedef {{ filter: SVGFilterElement, id: string, refs: number, cached: boolean }} FilterRecord */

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
  for (let i = 0; i <= n; i++) {
    const t = i / n
    a[i] = Math.pow(1 - Math.pow(t, 0.3), 2)
  }
  return a
})()

function ensureDefs() {
  /** @type {SVGSVGElement | null} */
  let svg = /** @type {SVGSVGElement | null} */ (/** @type {unknown} */ (document.getElementById(DEFS_ID)))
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

/*
 * 形状口径统一在 ./shapeSDF（SDF、角部权重、指数选择），此处不重复实现。
 * 轮廓与位移场使用同一套半径，避免角部出现缝隙。
 */
/**
 * @param {number} w
 * @param {number} h
 * @param {number} radius
 * @param {number} band
 * @param {number} strength
 * @param {boolean} outward
 * @param {number | undefined} curve
 * @param {number} power
 * @returns {string}
 */
function buildMap(w, h, radius, band, strength, outward, curve, power) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('位移图画布不可用')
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
      // curve 未指定时用 08 包的口径（(1 - t^0.30)^2，边缘带铺得宽）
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

/*
 * 位移图缓存
 * 位移图只由降采样尺寸、圆角、band、strength、curve 决定，与具体元素无关。
 * 同 key 复用同一份 dataURL，一屏只需计算少数几种尺寸。
 * 用 Map 插入顺序实现 LRU：命中移到队尾，超限淘汰队首。
 */
/** @type {Map<string, MapEntry>} */
const mapCache = new Map()
const MAP_CACHE_MAX = 64
/* 缓存同时受条数与字节预算约束。dataURL 是 base64 文本，一张 360×360
   位移图编码后可达几十 KB，仅按条数限制可能占用十几 MB。 */
const MAP_CACHE_MAX_BYTES = 24 * 1024 * 1024
let mapCacheBytes = 0

/**
 * @param {string} key
 * @param {number} w
 * @param {number} h
 * @param {number} radius
 * @param {number} band
 * @param {number} strength
 * @param {boolean} outward
 * @param {number | undefined} curve
 * @param {number} power
 * @returns {string}
 */
function buildMapCached(key, w, h, radius, band, strength, outward, curve, power) {
  const hit = mapCache.get(key)
  if (hit) {
    mapCache.delete(key)
    mapCache.set(key, hit)
    return hit.dataUrl
  }
  const dataUrl = buildMap(w, h, radius, band, strength, outward, curve, power)
  const entry = { dataUrl, bytes: dataUrl.length }
  mapCache.set(key, entry)
  mapCacheBytes += entry.bytes
  while (mapCache.size > 1 && (mapCache.size > MAP_CACHE_MAX || mapCacheBytes > MAP_CACHE_MAX_BYTES)) {
    const oldestKey = mapCache.keys().next().value
    if (!oldestKey) break
    const old = mapCache.get(oldestKey)
    if (!old) break
    mapCache.delete(oldestKey)
    mapCacheBytes -= old.bytes
  }
  return dataUrl
}

/** @type {Map<HTMLElement, { dispose: () => void, rebuild: () => void }>} */
const registry = new Map()

/*
 * filter 在同 key 之间共用
 * 同尺寸、同 band / strength / outward / curve 的面，filter 内容完全一致
 * （userSpaceOnUse 的 width/height 也相同），可以共用同一组 filter。
 *
 * 首次进入只创建少数几种尺寸；切回页面时命中缓存；<defs> 挂在 body 上，
 * 不随页面切换销毁。引用计数归零时不立即删除，留给下次复用；
 * 缓存超上限时才回收 refs 为 0 的条目。
 */
/** @type {Map<string, FilterRecord>} */
const filterCache = new Map()
let filterSeq = 0
const FILTER_CACHE_MAX = 48

/**
 * @param {Element} defs
 * @param {string} key
 * @param {number} w
 * @param {number} h
 * @param {number} strength
 * @param {string} map
 * @param {number} [chroma]
 * @returns {FilterRecord}
 */
function acquireFilter(defs, key, w, h, strength, map, chroma = 0) {
  const hit = filterCache.get(key)
  if (hit) {
    hit.refs++
    return hit
  }
  // 缓存已满且没有可回收的空闲 filter：本次仍要创建，但不再塞进 Map。
  // 原实现到 48 后 break，继续无限 set，refs 仍 >0 的条目只增不减。
  const canCache = filterCache.size < FILTER_CACHE_MAX || [...filterCache.values()].some((r) => r.refs <= 0)
  const id = 'lgf' + ++filterSeq
  const filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter')
  filter.setAttribute('id', id)
  filter.setAttribute('color-interpolation-filters', 'sRGB')
  filter.setAttribute('x', '0')
  filter.setAttribute('y', '0')
  filter.setAttribute('filterUnits', 'userSpaceOnUse')
  filter.setAttribute('width', String(w))
  filter.setAttribute('height', String(h))
  if (chroma > 0) {
    /*
     * 色散：三份采样，通道位移量不同 —— 折射率随波长变化，R 弯得最少、B 弯得最多。
     * 每份再用 feColorMatrix 只留一个通道，两次 screen 叠回。
     * 代价是每块玻璃多两趟全尺寸采样，所以不给会动的件开：
     * opts.chroma 由白名单显式给，.ctx-menu 0.35、.nav-pill-face 0.18，其余全部 0。
     * 关键：backdrop-filter 的 SourceGraphic alpha 是 0。色散通道若继承这个 alpha，
     * screen 结果会被 Chromium 渲染成一块灰板；把每个通道的 alpha 强制为 1，
     * 只让 RGB 参与 screen，色散保留、灰底消失。
     */
    const s0 = strength * 2
    const step = chroma * 2
    filter.innerHTML =
      '<feImage result="map" preserveAspectRatio="none"/>' +
      `<feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G" scale="${s0}" result="dR"/>` +
      '<feColorMatrix in="dR" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1" result="chR"/>' +
      `<feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G" scale="${s0 + step}" result="dG"/>` +
      '<feColorMatrix in="dG" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 1" result="chG"/>' +
      `<feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G" scale="${s0 + step * 2}" result="dB"/>` +
      '<feColorMatrix in="dB" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 1" result="chB"/>' +
      '<feBlend in="chR" in2="chG" mode="screen" result="rg"/>' +
      '<feBlend in="rg" in2="chB" mode="screen"/>'
  } else {
    filter.innerHTML =
      '<feImage result="map" preserveAspectRatio="none"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G"/>'
    const displacement = filter.querySelector('feDisplacementMap')
    if (!displacement) throw new Error('位移滤镜创建失败')
    displacement.setAttribute('scale', String(strength * 2))
  }
  const feImage = filter.querySelector('feImage')
  if (!feImage) throw new Error('位移图节点创建失败')
  feImage.setAttribute('href', map)
  feImage.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', map)
  feImage.setAttribute('x', '0')
  feImage.setAttribute('y', '0')
  feImage.setAttribute('width', String(w))
  feImage.setAttribute('height', String(h))
  defs.appendChild(filter)
  const rec = { filter, id, refs: 1, cached: canCache }
  if (canCache) {
    filterCache.set(key, rec)
    while (filterCache.size > FILTER_CACHE_MAX) {
      let dropped = false
      for (const [k, r] of filterCache) {
        if (r.refs <= 0) {
          r.filter.remove()
          filterCache.delete(k)
          dropped = true
          break
        }
      }
      if (!dropped) break
    }
  }
  return rec
}

/** @param {FilterRecord | null | undefined} rec */
function releaseFilter(rec) {
  if (!rec) return
  rec.refs--
  // 未进缓存的临时 filter 不再被任何元素引用时立即从 DOM 上摘掉，避免无限堆积
  if (rec.refs <= 0 && !rec.cached) {
    try {
      rec.filter.remove()
    } catch (_) {}
  }
}

/*
 * pre：由调用方（glassSurfaces 的批量扫描）预先量好的几何。不传时自己量 —— 每个面内部「读 rect → 写 style」交替，会逼浏览器每面重排一次；
 * 一屏几十个面时这些强制布局往返就是长任务的主成分。批量扫描时先一次性读完全部，再把 pre 传进来，写入阶段就没有读了。
 */
/**
 * @param {HTMLElement | null} el
 * @param {GlassOptions} [opts]
 * @param {GlassRect | null} [pre]
 * @returns {() => void}
 */
export function applyGlass(el, opts = {}, pre = null) {
  if (!el) return () => {}
  // 扫描器与 <Glass> 可能先后对同一个宿主调用 applyGlass。必须先回收旧实例，
  // 否则会再建一个 ResizeObserver、覆盖 registry，前一个 observer/filter 引用永久泄漏。
  // 这样能保证一个元素同一时间只有一份玻璃。
  registry.get(el)?.dispose()
  const defs = ensureDefs()
  if (!defs) throw new Error('液态玻璃 defs 不可用')

  let lastKey = ''
  /** @type {FilterRecord | null} */
  let held = null
  let debounceTimer = 0
  let rafId = 0
  let disposed = false

  const buildImpl = () => {
    rafId = 0
    if (disposed || !el.isConnected) return
    /* 外观档位只改 CSS 的功能层面色/不透明度，折射滤镜链本身不重建：玻璃始终保留折射，只是背后内容被更多或更少的着色层压住。 */
    let w, h, cssRadius
    /*
     * pre 是扫描时一次性量的几何，但扫描可能发生在元素还没完成布局的那一帧（刚插入的
     * 卡片、图片未就位、容器 display 刚切换），此时 pre 是 0×0。若无条件信任它，下面
     * `w < 4` 会直接返回，而这个元素已经进了 registry，之后只能靠 ResizeObserver 重试 ——
     * 偏偏每次重试还带着同一个 0×0 的 pre，于是永远挂不上。所以 pre 不可用时回落到实测。
     */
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
    // pre 只服务首次建图；之后 ResizeObserver 重建必须重新量，否则窗口/栏位缩放后玻璃一直保持首次扫描的旧尺寸。
    pre = null
    if (opts.radius != null) cssRadius = opts.radius
    const radius = Math.min(cssRadius, Math.min(w, h) / 2)
    const minDim = Math.min(w, h)
    const band = opts.band ?? Math.min(Math.max(minDim * 0.45, 18), 72)
    /*
     * 上限 48.5 → feDisplacementMap scale = strength*2 = 97。设计基准是
     * 「边缘宽度 34–36 / 折射强度 33 / scale 97」：位移图按 -1..1 归一化，
     * 再由 scale 放大，所以 97 = 48.5×2。参数口径固定，便于后续核对。
     */
    const strength = opts.strength ?? Math.min(Math.max(band * 0.85, 12), 48.5)
    /*
     * 色散默认分档：浮层（diffuse ≥ 10）开 0.35；胶囊按 0.18 的轻色散单独给，
     * 播放条/内容卡一律 0 —— 色散只有静态大玻璃才看得见，给每帧动的件大开
     * 会直接吃掉帧。这里只保证「chroma 变化会让 filter 重建」，渲染分支不接。
     */
    /*
     * 默认按扩散分档：浮层（diffuse ≥ 10）开 0.35；胶囊按 0.18 的轻色散单独给，播放条/内容卡一律 0 —— 色散是"静态大玻璃"才看得见的东西，给每帧动的件大开
     * 会直接吃掉帧。
     */
    const chroma = opts.chroma || 0
    /* 指数与 CSS 轮廓同源：有 corner-shape: squircle 的面就是 3，胶囊自动退回圆弧 2。opts.squircle 仍可显式覆盖（探针 / 调试）。 */
    const power = powerFor(radius, minDim, opts.squircle)

    /*
     * key 分两级（R1）
     * · 位移图：只由「宽高比 + 相对半径 + 相对带宽 + strength / outward / curve / 指数」决定，与实际像素尺寸无关。同形状不同尺寸（一屏 29 张卡的常见情形）共用一张图，
     * PNG 编码与 GPU 读回各只做一次。· filter：绑死 userSpaceOnUse 的 width/height，必须带实际尺寸，不能跨尺寸共用。
     */
    const ar = Math.max(w, h) / minDim
    const mapKey = `ar${ar.toFixed(3)}r${(radius / minDim).toFixed(4)}b${(band / minDim).toFixed(4)}s${strength}o${opts.outward === true ? 1 : 0}c${opts.curve ?? '-'}q${power}`
    const filterKey = `${mapKey}c${chroma}w${w}h${h}`
    if (filterKey === lastKey) return
    lastKey = filterKey

    // 长边固定 MAP_LONG_SIDE，短边 = 长边 / 宽高比（下限 24）
    // feImage preserveAspectRatio="none" 再拉回元素尺寸。
    const mw = Math.max(24, Math.round(w >= h ? MAP_LONG_SIDE : MAP_LONG_SIDE / ar))
    const mh = Math.max(24, Math.round(w >= h ? MAP_LONG_SIDE / ar : MAP_LONG_SIDE))
    const mapScale = MAP_LONG_SIDE / Math.max(w, h)
    const map = buildMapCached(
      mapKey,
      mw,
      mh,
      radius * mapScale,
      Math.max(2, band * mapScale),
      strength,
      opts.outward === true,
      opts.curve,
      power,
    )

    if (held) {
      releaseFilter(held)
      held = null
    }
    held = acquireFilter(defs, filterKey, w, h, strength, map, chroma)

    /*
     * 扩散 + 折射
     * iOS 的 regular glass 分两层：先用扩散柔化背后复杂内容，再折射边缘。
     * 这里用 filter 函数链实现，blur 在前、url 在后：先模糊 backdrop，
     * 再把模糊后的画面做位移。顺序不能反，否则折射边缘会被糊掉。
     * diffuse 是每块面的基础扩散；--lg-frost 是 Liquid Glass 滑杆拉满后
     * 追加的真实 backdrop 扩散，默认 .5 时为 0，不改变原有外观。
     * 这属于玻璃自身的模糊层，不是额外叠一张 CSS 白膜。
     */
    const diffuse = opts.diffuse ?? 0
    const fn = `blur(calc(${diffuse}px + var(--lg-frost, 0px))) url(#${held.id})`
    el.style.setProperty('backdrop-filter', fn, 'important')
    el.style.setProperty('-webkit-backdrop-filter', fn, 'important')
    el.setAttribute('data-glass', 'svg')
  }

  const build = () => {
    try {
      buildImpl()
    } catch (e) {
      // 折射件构建失败时给内容层一个可命中的失败标记。
      // 若只留空白，data-glass="failed" 的兜底样式永远不会生效。
      el.setAttribute('data-glass', 'failed')
      console.warn('[glass] 构建失败', e)
    }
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
    if (held) {
      releaseFilter(held)
      held = null
    }
    el.style.removeProperty('backdrop-filter')
    el.style.removeProperty('-webkit-backdrop-filter')
    el.removeAttribute('data-glass')
    registry.delete(el)
  }

  registry.set(el, {
    dispose,
    rebuild: () => {
      lastKey = ''
      build()
    },
  })
  return dispose
}

/* 切换「降低透明度」后需要把所有已挂载的面重算一次：实心态要撤滤镜，回到标准态要重新构图并挂回折射。 */
export function rebuildGlass() {
  for (const [, v] of registry) {
    try {
      v.rebuild?.()
    } catch (_) {}
  }
}

/** @param {HTMLElement | null} el */
export function disposeGlass(el) {
  if (!el) return
  registry.get(el)?.dispose()
}

/* 元素被移除时兜底回收：给扫描器用，避免 filter 及其 base64 位移图长期堆积 */
/** @param {Node | null} root @returns {number} */
export function disposeGlassTree(root) {
  if (!root || root.nodeType !== 1) return 0
  const host = /** @type {HTMLElement} */ (root)
  const scope = /** @type {ParentNode} */ (root)
  let n = 0
  if (registry.has(host)) {
    disposeGlass(host)
    n++
  }
  if (scope.querySelectorAll) {
    for (const el of scope.querySelectorAll('[data-glass]')) {
      const item = /** @type {HTMLElement} */ (el)
      if (registry.has(item)) {
        disposeGlass(item)
        n++
      }
    }
  }
  return n
}
