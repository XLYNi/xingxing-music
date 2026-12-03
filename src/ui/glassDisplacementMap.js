/*
 * 液态玻璃位移图的生成与缓存
 *
 * 位移图按元素实际 border-radius 用圆角矩形 SDF 生成：中间恒为 0，只有贴边一圈弯折。
 * 长边固定 MAP_LONG_SIDE（320），短边按比例、下限 24——尺寸只由宽高比决定，
 * 所以「同形状不同尺寸」可以共用同一张图；具体像素无法参与 key。
 *
 * 缓存放在这里而不是 glassSurface：它是纯数据，不碰 DOM filter 注册表。
 */
import { sdFromQ, cornerWeight } from './shapeSDF'

/** @typedef {{ dataUrl: string, bytes: number }} MapEntry */

export const MAP_LONG_SIDE = 320
const FADE_TABLE = (() => {
  const n = 256
  const a = new Float32Array(n + 1)
  for (let i = 0; i <= n; i++) {
    const t = i / n
    a[i] = Math.pow(1 - Math.pow(t, 0.3), 2)
  }
  return a
})()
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
export function buildMap(w, h, radius, band, strength, outward, curve, power) {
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
export function buildMapCached(key, w, h, radius, band, strength, outward, curve, power) {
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
