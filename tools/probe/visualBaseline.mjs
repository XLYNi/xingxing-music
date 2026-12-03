/*
 * 视觉基线比对纯函数：不读文件、不退出进程，便于单元测试覆盖。
 *
 * 尺寸不作为硬失败：同一页面在不同 DPR 下截图像素数会成比例变化，但宽高比
 * 不变，64×64 RGB 块指纹仍可直接比较。宽高比变化超过 2% 才视为窗口/布局
 * 结构变化并失败。
 *
 * 通过条件同时看两项：
 * - 全局 MAE ≤ threshold：控制整屏平均色差；
 * - 块级最大差 ≤ blockThreshold：防止一处小按钮/图标的局部变色被大面积背景稀释。
 */
import {
  DEFAULT_BLOCK_THRESHOLD,
  DEFAULT_MAE_THRESHOLD,
  fingerprintBlockMax,
  fingerprintMae,
} from './visualFingerprint.mjs'

export const ASPECT_TOLERANCE = 0.02

/**
 * @typedef {Object} VisualShot
 * @property {string} name
 * @property {string} [hash]
 * @property {number} width
 * @property {number} height
 * @property {string} fp
 */

/**
 * @param {{ shots?: VisualShot[] }} baseline
 * @param {{ shots: VisualShot[] }} current
 * @param {number} [threshold]
 * @param {number} [blockThreshold]
 */
export function diffBaselines(
  baseline,
  current,
  threshold = DEFAULT_MAE_THRESHOLD,
  blockThreshold = DEFAULT_BLOCK_THRESHOLD,
) {
  /** @type {VisualShot[]} */
  const expectedShots = baseline.shots || []
  const expected = new Map(expectedShots.map((shot) => [shot.name, shot]))
  const actual = new Map(current.shots.map((shot) => [shot.name, shot]))
  /** @type {string[]} */
  const failures = []
  /** @type {string[]} */
  const passes = []
  /** @type {string[]} */
  const notes = []

  for (const [name, want] of expected) {
    const got = actual.get(name)
    if (!got) {
      failures.push(`${name}：本次巡检缺少这个状态`)
      continue
    }
    const wantW = Number(want.width)
    const wantH = Number(want.height)
    const gotW = Number(got.width)
    const gotH = Number(got.height)
    if (!(wantW > 0 && wantH > 0 && gotW > 0 && gotH > 0)) {
      failures.push(`${name}：截图尺寸非法（${want.width}×${want.height} → ${got.width}×${got.height}）`)
      continue
    }
    const wantRatio = wantW / wantH
    const gotRatio = gotW / gotH
    if (Math.abs(wantRatio - gotRatio) / wantRatio > ASPECT_TOLERANCE) {
      failures.push(`${name}：宽高比 ${wantRatio.toFixed(3)} → ${gotRatio.toFixed(3)}（窗口或布局结构变化）`)
      continue
    }
    if (wantW !== gotW || wantH !== gotH) {
      notes.push(`${name}：截图尺寸 ${wantW}×${wantH} → ${gotW}×${gotH}，按指纹继续比对`)
    }
    if (want.hash && want.hash === got.hash) {
      passes.push(`${name} 像素一致`)
      continue
    }
    const mae = fingerprintMae(want.fp, got.fp)
    const blockMax = fingerprintBlockMax(want.fp, got.fp)
    // 单状态可自带更宽的块级阈值：合成器侧的循环高光（播放条描边、侧栏高亮胶囊）
    // 相位无法用 CSS 钉死，实测在固定几格里稳定漂 41~47，放全局会削弱其它状态的敏感度。
    const shotBlock = Number(want.blockThreshold || blockThreshold)
    const metrics = `MAE ${Number.isFinite(mae) ? mae.toFixed(2) : '∞'} / 块最大 ${Number.isFinite(blockMax) ? blockMax : '∞'}`
    if (mae <= threshold && blockMax <= shotBlock) {
      passes.push(`${name} 通过（${metrics}）`)
    } else {
      const reasons = []
      if (!(mae <= threshold)) reasons.push(`MAE > ${threshold}`)
      if (!(blockMax <= shotBlock)) reasons.push(`块最大 > ${shotBlock}`)
      failures.push(`${name}：${metrics}（${reasons.join('，')}）`)
    }
  }
  for (const name of actual.keys()) {
    if (!expected.has(name)) failures.push(`${name}：基线里没有这个状态`)
  }
  return { failures, passes, notes }
}
