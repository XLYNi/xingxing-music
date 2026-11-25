// 两条液滴动画（封面页 liquidStage / 播放设置 psMorph）共用的缓动与格式化。
// 原先各写一份：同名函数两套实现（seg 一个有除零保护、一个没有；两位小数一个叫 r2、一个叫 f），
// 调一处忘另一处就会出现"两个弹层节奏不一样"。统一到这里，只此一份。
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

export const lerp = (a, b, k) => a + (b - a) * k

// 分段进度：b === a 时不能除出 Infinity（原先 liquidStage 那版没保护）
export const seg = (t, a, b) => clamp01((t - a) / (b - a || 1e-6))

export const easeIn = (k) => k * k * k
export const easeOut = (k) => 1 - Math.pow(1 - k, 3)
export const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
export const smooth = (k) => k * k * (3 - 2 * k)

// 坐标格式化：保留两位小数，够 SVG 精度且能让字符串短很多
export const r2 = (v) => Math.round(v * 100) / 100
