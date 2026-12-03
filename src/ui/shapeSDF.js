/*
 * 形状真值（R2 收口）
 * 一块玻璃的"角"在一个画面里其实出现了三次：1. CSS 轮廓 —— border-radius + corner-shape（浏览器裁出来的真实边界）
 * 2. 位移场 —— 圆角矩形 SDF，决定折射带落在哪里、弯多少
 * 3. 液滴路径 —— liquidPath 里的圆弧（形变过程中的中间态）
 * 三份各写各的，必然错位：轮廓是 r38、位移场按 r36 算，角上就有一圈"没弯到"的缝。这里只做一件事：把「角是什么曲线」变成唯一常量。· SQUIRCLE_K —— 连续曲率（iOS 的角）。CSS
 * 那边对应 `corner-shape: squircle`，实测与 superellipse(3) 的截面差 3.12%，与 se4 差 4.54%，所以取 3；不是 4 —— 别按"iOS 就是
 * k4"的老说法改，那是把两种曲线当成一种。· ROUND_K —— 标准圆弧，与浏览器 border-radius 的圆弧完全等价（k=2 时 p-范数
 * 退化成欧氏距离）。胶囊必须留在 ROUND_K：radius ≥ 短边一半时四个角两两相切，再抬指数会让角向外鼓出
 * 元素轮廓（位移带就跑到元素外面被裁掉，角上反而没有折射）。powerFor 负责这一条。
 */

export const ROUND_K = 2
export const SQUIRCLE_K = 3

/*
 * 圆角矩形 SDF 的 p-范数推广。qx/qy 是到"内缩矩形"的有符号距离（正数表示在矩形外）。k=2 → √(qx²+qy²) − r，与原圆弧一致；k>2 → 角部向外鼓、法线连续转，圆弧起点的折痕消失。
 */
/**
 * @param {number} qx
 * @param {number} qy
 * @param {number} r
 * @param {number} k
 * @returns {number}
 */
export function sdFromQ(qx, qy, r, k) {
  if (r < 0.5) return Math.max(qx, qy)
  if (qx <= 0 || qy <= 0) return Math.max(qx, qy) - r
  const a = qx / r
  const b = qy / r
  const n = Math.pow(Math.pow(a, k) + Math.pow(b, k), 1 / k)
  return (n - 1) * r
}

/* 角部权重：越靠角的 45° 方向越接近 1。squircle 的角是透镜焦点，聚光更狠 —— 折射强度按它加权，才是"角上被捏住、边中段被拉平"，而不是整圈均匀地弯。 */
/**
 * @param {number} qx
 * @param {number} qy
 * @param {number} r
 * @returns {number}
 */
export function cornerWeight(qx, qy, r) {
  if (r < 0.5 || qx <= 0 || qy <= 0) return 0
  return Math.min(Math.min(qx, qy) / r, 1)
}

/* 实际使用的指数：想要连续曲率时给 SQUIRCLE_K，胶囊强制退回圆弧。 */
/**
 * @param {number} radius
 * @param {number} minDim
 * @param {number | undefined} want
 * @returns {number}
 */
export function powerFor(radius, minDim, want) {
  if (radius >= minDim / 2 - 1) return ROUND_K
  return want && want > ROUND_K ? want : SQUIRCLE_K
}
