// 界面偏好里"跨文件要一致"的常量：字号档位只在这里定义一次。
// 之前 App（校验 + 弹窗）与 SettingsPage 各写了一份，改档位必须三处同步，漏一处就会
// 出现"能选但存不住 / 存住但看不清选项"的漂移。
export const FONT_STEPS = [[0.9, '小'], [1, '标准'], [1.1, '大'], [1.2, '特大']]
export const FONT_SCALES = FONT_STEPS.map(([v]) => v)
export const DEFAULT_FONT_SCALE = 1
