/*
 * 视觉回归指纹：PNG 截图按块平均降成 64×64 RGB 指纹，再以 base64 存进基线。
 *
 * 为什么不直接比 PNG 的 sha256：同一台机器能稳定，但 CI 与本地在字体栅格化、
 * 软件光栅批次上可能有极小差异，逐字节比较会把环境噪声报成视觉回归。
 * 为什么不用灰度：亮度相同的红/绿、蓝/黄在灰度上几乎一样，纯颜色改版会漏检。
 * 块平均保留 RGB 三通道，既能容忍抗锯齿差异，又能抓住布局、颜色、层级和尺寸变化。
 * 全局 MAE 会被大面积背景稀释，因此另外提供块级最大误差，专门抓局部小改动。
 */
import { PNG } from 'pngjs'

export const FP_SIZE = 64
export const FP_ALGORITHM = 'block-rgb-64'
export const DEFAULT_MAE_THRESHOLD = 2.5
export const DEFAULT_BLOCK_THRESHOLD = 40
const CHANNELS = 3

/** @param {Buffer} pngBuffer */
export function fingerprintPng(pngBuffer) {
  const png = PNG.sync.read(pngBuffer)
  const { width, height, data } = png
  /** @type {Uint8Array} */
  const out = new Uint8Array(FP_SIZE * FP_SIZE * CHANNELS)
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
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4
          r += data[i]
          g += data[i + 1]
          b += data[i + 2]
          count++
        }
      }
      const o = (by * FP_SIZE + bx) * CHANNELS
      const n = Math.max(1, count)
      out[o] = Math.round(r / n)
      out[o + 1] = Math.round(g / n)
      out[o + 2] = Math.round(b / n)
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
  if (left.length !== FP_SIZE * FP_SIZE * CHANNELS || right.length !== left.length) return null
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
 * 每个 64×64 块取三通道最大差值，再取全图最大。
 * 一处按钮、图标或状态点的局部变色会被背景稀释掉全局 MAE，但会把这一块推高。
 * @param {string} a @param {string} b
 */
export function fingerprintBlockMax(a, b) {
  const pair = decodePair(a, b)
  if (!pair) return Number.POSITIVE_INFINITY
  let worst = 0
  for (let i = 0; i < pair.left.length; i += CHANNELS) {
    const dr = Math.abs(pair.left[i] - pair.right[i])
    const dg = Math.abs(pair.left[i + 1] - pair.right[i + 1])
    const db = Math.abs(pair.left[i + 2] - pair.right[i + 2])
    worst = Math.max(worst, dr, dg, db)
  }
  return worst
}
