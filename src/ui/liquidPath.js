/*
 * 两条液滴动画（封面页浮层 liquidStage.js / 播放设置弹层 psMorph.js）共用的
 * 路径构件：
 * - capsuleD(g, p)：播放条标准胶囊（闭合），g = {bl,bt,bw,bh,R}
 * - roundRectD(x,y,w,h,r,p)：圆角矩形（闭合）
 * p 是坐标格式化函数 (x, y) => "… …"，绝对坐标或局部坐标由调用方注入。
 *
 * 这里只生成圆弧（K=0.5523 的三次贝塞尔近似）。连续曲率 squircle 不经过
 * 本文件：轮廓走 CSS corner-shape，位移带由 glassSurface 的 SDF 幂参数控制。
 */
export const K = 0.5523

/**
 * @typedef {{ bl: number, bt: number, bw: number, bh: number, R: number }} CapsuleGeom
 * @typedef {(x: number, y: number) => string} PointFormatter
 */

/** @param {CapsuleGeom} g @param {PointFormatter} p */
export function capsuleD(g, p) {
  const { bl, bt, bw, bh, R } = g
  const yb = bt + bh
  const right = bl + bw
  const k = K * R
  return [
    `M${p(bl + R, bt)}`,
    `L${p(right - R, bt)}`,
    `C${p(right - R + k, bt)} ${p(right, bt + R - k)} ${p(right, bt + R)}`,
    `L${p(right, yb - R)}`,
    `C${p(right, yb - R + k)} ${p(right - R + k, yb)} ${p(right - R, yb)}`,
    `L${p(bl + R, yb)}`,
    `C${p(bl + R - k, yb)} ${p(bl, yb - R + k)} ${p(bl, yb - R)}`,
    `L${p(bl, bt + R)}`,
    `C${p(bl, bt + R - k)} ${p(bl + R - k, bt)} ${p(bl + R, bt)}`,
    'Z',
  ].join('')
}

/**
 * @param {number} x @param {number} y @param {number} w @param {number} h
 * @param {number} r @param {PointFormatter} p
 */
export function roundRectD(x, y, w, h, r, p) {
  const rr = Math.max(0.5, Math.min(r, w / 2, h / 2))
  const k = K * rr
  return [
    `M${p(x + rr, y)}`,
    `L${p(x + w - rr, y)}`,
    `C${p(x + w - rr + k, y)} ${p(x + w, y + rr - k)} ${p(x + w, y + rr)}`,
    `L${p(x + w, y + h - rr)}`,
    `C${p(x + w, y + h - rr + k)} ${p(x + w - rr + k, y + h)} ${p(x + w - rr, y + h)}`,
    `L${p(x + rr, y + h)}`,
    `C${p(x + rr - k, y + h)} ${p(x, y + h - rr + k)} ${p(x, y + h - rr)}`,
    `L${p(x, y + rr)}`,
    `C${p(x, y + rr - k)} ${p(x + rr - k, y)} ${p(x + rr, y)}`,
    'Z',
  ].join('')
}
