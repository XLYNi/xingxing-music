// 界面偏好中需要跨文件一致的常量：字号档位只在此定义，
// 避免校验、设置页与持久化各自维护一份而出现漂移。
export const FONT_STEPS: ReadonlyArray<readonly [number, string]> = [
  [0.9, '小'],
  [1, '标准'],
  [1.1, '大'],
  [1.2, '特大'],
]
export const FONT_SCALES: readonly number[] = FONT_STEPS.map(([value]) => value)
export const DEFAULT_FONT_SCALE = 1
