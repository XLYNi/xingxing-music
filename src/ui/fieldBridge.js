/*
 * 场模型：丝宽的上界。
 *
 * psMorph 的手写抽丝腰宽（58 → 9 → 5 → 0）与 liquidStage 的比例曲线
 * （nwf 1 → 0.16 → 0.11）看似两套物理，但前者的两个观测点
 * t=0.36 gap=34 → nw=9、t=0.46 gap=42 → nw=5 落在同一直线
 * nw = (2k − gap) / 2 上，解得 k=26=0.213×袋宽122。说明手写曲线一直压在
 * “刚好能连住、再粗就不像丝”的极限上。形变（收腰、抬离、抽长）仍归动画管，
 * 这里只给一条上界：腰不许比它粗。gap 超过 2k 时丝宽为 0，即断丝，
 * 与 psMorph 在 t=0.496 断丝的时刻吻合。
 *
 * liquidStage 的 nwf 是占头宽的比例，nw = w·nwf 约 14px，靠位置
 * （丝贴条的外侧壁、下方是空气）表现分离，宽度不随间隙变化。它是形变参数，
 * 不是距离导出量，套用场极限反而会被算成 0。因此 stage 保留自己的曲线，
 * 两者不是同一个物理量。
 */

/* k / 形状特征尺度：26 / 122 = 0.213（由 psMorph 两个观测点反解，见文件头） */
export const NECK_K_RATIO = 26 / 122

/*
 * 场允许的最大丝宽（单侧半宽）。gap ≤ 0（两形状贴住）时返回 Infinity —— 贴合态
 * 本来就没有"丝"，腰宽由形变接管，不该被这条上界压。
 */
/** @param {number} gap @param {number} scale @param {number} [kRatio] */
export function neckLimit(gap, scale, kRatio = NECK_K_RATIO) {
  if (!(gap > 0)) return Infinity
  const k = scale * kRatio
  const gBreak = 2 * k
  if (gap >= gBreak) return 0
  return (gBreak - gap) / 2
}
