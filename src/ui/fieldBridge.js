/* 场模型：丝宽的物理上限（V2 P19「smin」/ V4 P32-P33「距离场」/ V7「不画边画场」）

   —— 为什么需要它 ——
   psMorph 里那段"抽丝"的腰宽是手写的（58 → 9 → 5 → 0），liquidStage 里是另一套
   （nwf 1 → 0.16 → 0.11）。两处各写一遍，看起来像两个不同的物理。

   但把 psMorph 的两个观测点摆出来就露了底：
       t=0.36  gap = PS_LIFT   = 34  → nw = 9
       t=0.46  gap = PS_ROOM   = 42  → nw = 5
   这两点精确落在同一条直线上： nw = (2k − gap) / 2，解得 k = 26 = 0.213 × 袋宽 122。
   也就是说手写曲线并不是另立一套，它一直压在"场允许的最大丝宽"这条极限上 ——
   刚好能连住、再粗一点就不像丝的那一线。

   所以这里不用"再发明一条曲线"：形变（收腰、抬离、抽长）仍然归动画管，
   场只负责一条**上界** —— 腰不许比它粗。gap 一旦超过 2k，两形状之间就再也
   挂不住任何东西（丝宽 0，断丝），这与 psMorph 手写的 t=0.496 断丝时刻吻合。

   —— 为什么 stage 不进这个模型 ——
   liquidStage 的 nwf 是"占头宽的比例"，nw = w·nwf 恒在 14px 上下，它靠**位置**
   （丝贴着条的外侧壁、下面全是空气）表现分离，宽度不随间隙变化 —— 那是形变参数
   不是距离导出量，套场极限反而会把它算成 0。所以 stage 保留自己的曲线，
   只在注释里标清两者不是同一个物理量。
*/

/* k / 形状特征尺度：26 / 122 = 0.213（由 psMorph 两个观测点反解，见文件头） */
export const NECK_K_RATIO = 26 / 122

/* 场允许的最大丝宽（单侧半宽）。gap ≤ 0（两形状贴住）时返回 Infinity —— 贴合态
   本来就没有"丝"，腰宽由形变接管，不该被这条上界压。 */
export function neckLimit(gap, scale, kRatio = NECK_K_RATIO) {
  if (!(gap > 0)) return Infinity
  const k = scale * kRatio
  const gBreak = 2 * k
  if (gap >= gBreak) return 0
  return (gBreak - gap) / 2
}

/* 断丝间隙：超过它就挂不住了（psMorph 的 t=.496 对应 2k = 52） */
export function breakGap(scale, kRatio = NECK_K_RATIO) {
  return 2 * scale * kRatio
}
