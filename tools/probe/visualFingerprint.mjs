/*
 * 视觉回归指纹：PNG 截图按块统计 RGB 的均值、最小值与最大值，降成 96×96×9 指纹。
 *
 * 为什么不直接比 PNG 的 sha256：同一台机器能稳定，但 CI 与本地在字体栅格化、
 * 软件光栅批次上可能有极小差异，逐字节比较会把环境噪声报成视觉回归。
 * 为什么不用灰度：亮度相同的红/绿、蓝/黄在灰度上几乎一样，纯颜色改版会漏检。
 *
 * 旧版只存块均值：一条 1px 的分隔线/描边被 20 多像素的块平均后只剩个位数差，
 * 很容易落在阈值下面。这里在均值之外再存每块 RGB 的最小值与最大值：一条
 * 1px 黑线会把 min 拉到 0，一条 1px 白线会把 max 推到 255，局部细节不再被
 * 平均抹平。均值仍用于控制整体色差，min/max 用于抓细小的高对比变化。
 */
import { PNG } from 'pngjs'

export const FP_SIZE = 96
export const FP_CHANNELS = 9
export const FP_ALGORITHM = 'block-rgb-range-96'
export const DEFAULT_MAE_THRESHOLD = 2.5
export const DEFAULT_BLOCK_THRESHOLD = 40
const AVG_OFFSET = 0
const MIN_OFFSET = 3
const MAX_OFFSET = 6

/** @param {Buffer} pngBuffer */
export function fingerprintPng(pngBuffer) {
  const png = PNG.sync.read(pngBuffer)
  const { width, height, data } = png
  /** @type {Uint8Array} */
  const out = new Uint8Array(FP_SIZE * FP_SIZE * FP_CHANNELS)
  for (let by = 0; by < FP_SIZE; by++) {
    const y0 = Math.floor((by * height) / FP_SIZE)
    const y1 = Math.max(y0 + 1, Math.floor(((by + 1) * height) / FP_SIZE))
    for (let bx = 0; bx < FP_SIZE; bx++) {
      const x0 = Math.floor((bx * width) / FP_SIZE)
      const x1 = Math.max(x0 + 1, Math.floor(((bx + 1) * width) / FP_SIZE))
      let r = 0
      let g = 0
      let b = 0
      let count = 0
      let minR = 255
      let minG = 255
      let minB = 255
      let maxR = 0
      let maxG = 0
      let maxB = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4
          const pr = data[i]
          const pg = data[i + 1]
          const pb = data[i + 2]
          r += pr
          g += pg
          b += pb
          if (pr < minR) minR = pr
          if (pg < minG) minG = pg
          if (pb < minB) minB = pb
          if (pr > maxR) maxR = pr
          if (pg > maxG) maxG = pg
          if (pb > maxB) maxB = pb
          count++
        }
      }
      const o = (by * FP_SIZE + bx) * FP_CHANNELS
      const n = Math.max(1, count)
      out[o + AVG_OFFSET] = Math.round(r / n)
      out[o + AVG_OFFSET + 1] = Math.round(g / n)
      out[o + AVG_OFFSET + 2] = Math.round(b / n)
      out[o + MIN_OFFSET] = minR
      out[o + MIN_OFFSET + 1] = minG
      out[o + MIN_OFFSET + 2] = minB
      out[o + MAX_OFFSET] = maxR
      out[o + MAX_OFFSET + 1] = maxG
      out[o + MAX_OFFSET + 2] = maxB
    }
  }
  return {
    width,
    height,
    fp: Buffer.from(out).toString('base64'),
  }
}

/** @param {string} a @param {string} b */
function decodePair(a, b) {
  const left = Buffer.from(String(a || ''), 'base64')
  const right = Buffer.from(String(b || ''), 'base64')
  if (left.length !== FP_SIZE * FP_SIZE * FP_CHANNELS || right.length !== left.length) return null
  return { left, right }
}

/** @param {string} a @param {string} b */
export function fingerprintMae(a, b) {
  const pair = decodePair(a, b)
  if (!pair) return Number.POSITIVE_INFINITY
  let sum = 0
  for (let i = 0; i < pair.left.length; i++) sum += Math.abs(pair.left[i] - pair.right[i])
  return sum / pair.left.length
}

/**
 * 每个块取 9 个通道的最大差值，再取全图最大。
 * 一处按钮、图标、状态点或 1px 描边的局部变色会被背景稀释掉全局 MAE，
 * 但会把这一块的 min/max 通道推高。
 * @param {string} a @param {string} b
 */
export function fingerprintBlockMax(a, b) {
  const pair = decodePair(a, b)
  if (!pair) return Number.POSITIVE_INFINITY
  let worst = 0
  for (let i = 0; i < pair.left.length; i++) {
    const delta = Math.abs(pair.left[i] - pair.right[i])
    if (delta > worst) worst = delta
  }
  return worst
}
