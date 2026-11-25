/* 两条液滴动画（封面页浮层 liquidStage.js / 播放设置弹层 psMorph.js）共用的
   路径构件 —— 之前两边各抄了一份，改一处必漏另一处。

   - `capsuleD(g, p)`：播放条那圈标准胶囊（闭合），g = {bl,bt,bw,bh,R}
   - `roundRectD(x,y,w,h,r,p)`：圆角矩形（闭合）
   p 是坐标格式化函数 `(x, y) => "… …"`，绝对坐标或局部坐标都由调用方注入。

   ⚠ 这里只有**圆弧**（K=0.5523 的三次贝塞尔圆弧近似）。连续曲率（squircle）
   不在 path 里：轮廓走 `corner-shape`，位移带靠 glassSurface 的 SDF 幂参数，
   两套都不经过本文件。别在这里补 squircle。 */
export const K = 0.5523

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
