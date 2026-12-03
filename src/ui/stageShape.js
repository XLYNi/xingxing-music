/*
 * 转场形状的时间轴：纯函数，只接收 (t, geo, sheetRect, W, H)，不碰 DOM。
 * 独立成模块便于单独验证：同一个 t 在任何环境下都应得到同一个 frame。
 */
import { STAGE } from './stageConstants.js'

/** @param {number} a @param {number} b @param {number} x */
const smooth = (a, b, x) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return u * u * (3 - 2 * u)
}
/** @param {number} a @param {number} b @param {number} k */
const lerpv = (a, b, k) => a + (b - a) * k

/**
 * @param {{
 *   t: number,
 *   geo: { bl: number, bt: number, bw: number, bh: number, R: number },
 *   sheetRect?: DOMRect | null,
 *   W: number,
 *   H: number,
 *   dpr?: number,
 * }} args
 */
export function shapeFrame({ t: tv, geo, sheetRect = null, W, H, dpr = 1 }) {
  /* 五段：鼓包 → 拉丝 → 断开 → 飞行 → 展开。鼓起点刻意避开封面正上方，否则泡看起来像"封面被提了起来"。 */
  const seedCX = geo.bl + 66
  const g1 = smooth(0.04, 0.2, tv) // 根：条上沿长出一小块
  const g2 = smooth(0.2, 0.4, tv) // 头：从根上冒出来
  const g3 = smooth(0.4, 0.46, tv) // 定型：再抬一点就停住，为收腰留静止段
  const g4 = smooth(0.62, 0.86, tv) // 断开 + 飞行长大
  const g5 = smooth(0.82, 1.0, tv) // 展开铺满整页

  const headStartY = geo.bt - STAGE.HEAD_LIFT
  const gNeck = smooth(0.46, 0.6, tv) // 收腰：头缓慢上升 + k 收紧（提前收完，细颈要出现在断开之前）
  const cY = lerpv(
    lerpv(
      lerpv(lerpv(lerpv(headStartY, headStartY - 16, g2), headStartY - 26, g3), headStartY - 116, gNeck),
      H * 0.4,
      g4,
    ),
    H * 0.5,
    g5,
  )
  const cX = lerpv(seedCX, W * 0.5, g4)

  const bw0 = lerpv(lerpv(lerpv(6, 78, g1), 66, g2), 72, g3)
  const bh0 = lerpv(lerpv(lerpv(6, 92, g1), 90, g2), 82, g3)
  const pw = lerpv(lerpv(bw0, W * 0.4, g4), W, g5)
  const ph = lerpv(lerpv(bh0, H * 0.56, g4), H, g5)

  /* 根：中心压在上沿，下半截由裁切线切掉。它只负责给头一个"从条里挤出来"的来源。 */
  const rootW = lerpv(lerpv(lerpv(50, 132, g1), 96, g2), 0, g4)
  const rootH = lerpv(lerpv(lerpv(24, 44, g1), 40, g2), 0, g4)
  const rootR = Math.min(rootW, rootH) * 0.5

  const meas =
    sheetRect && sheetRect.width > 120
      ? {
          x: sheetRect.left,
          y: sheetRect.top,
          w: sheetRect.width,
          h: sheetRect.height,
          r: Math.min(26, Math.min(sheetRect.width, sheetRect.height) * 0.5),
        }
      : null

  return {
    dpr: Math.min(Number(dpr) || 1, 2),
    t: tv,
    tau: STAGE.TAU,
    sig: STAGE.SIG,
    bar: { x: geo.bl, y: geo.bt, w: geo.bw, h: geo.bh, r: geo.R },
    panel: meas || {
      x: cX - pw * 0.5,
      y: cY - ph * 0.5,
      w: pw,
      h: ph,
      r: Math.min(lerpv(lerpv(34, 30, g2), 26, g5), Math.min(pw, ph) * 0.5),
    },
    root: { x: seedCX - rootW * 0.5, y: geo.bt + 2 - rootH * 0.5, w: rootW, h: rootH, r: rootR },
    baseY: geo.bt,
    strength: 12,
    bgBlur: 0.012, // 磨砂：把背后糊成色块，糊得不够面板就与背景同色、看不见
    /*
     * 取色支路按时间切分，不按面板尺寸切：
     * 鼓包段使用向上拽的位移（uvLift）；拉丝断开前后统一换成面板反查条内（uvScale）。
     * 按宽度切会让两支在面板生长期间混合，留下竖向糊纹。
     */
    liftW: 1 - smooth(0.54, 0.62, tv),
    chroma: 0.12,
    k: lerpv(STAGE.K_WELD, STAGE.K_GONE, gNeck),
    fade: 1,
    /* 条本体交给 DOM：料的 alpha 在条上沿以下切掉，按钮和封面才不会消失。面板铺到一定宽度以后（开始盖整屏）这个切口自动放开，交给 sheet 淡入接。 */
    clipBar: 1 - smooth(320, 620, pw),
  }
}
