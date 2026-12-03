// 两条液滴动画（封面页 liquidStage / 播放设置 psMorph）共用的缓动与格式化。
// 同名函数只保留一份实现，避免两处动画节奏漂移。
/** @param {number} v */
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** @param {number} a @param {number} b @param {number} k */
export const lerp = (a, b, k) => a + (b - a) * k

// 分段进度：b === a 时用极小分母，避免除出 Infinity。
/** @param {number} t @param {number} a @param {number} b */
export const seg = (t, a, b) => clamp01((t - a) / (b - a || 1e-6))

/** @param {number} k */
export const easeIn = (k) => k * k * k
/** @param {number} k */
export const easeOut = (k) => 1 - Math.pow(1 - k, 3)
/** @param {number} k */
export const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
/** @param {number} k */
export const smooth = (k) => k * k * (3 - 2 * k)

// 坐标格式化：保留两位小数，够 SVG 精度且能让字符串短很多
/** @param {number} v */
export const r2 = (v) => Math.round(v * 100) / 100
