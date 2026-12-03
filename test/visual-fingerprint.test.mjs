import test from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import {
  FP_CHANNELS,
  FP_SIZE,
  fingerprintBlockMax,
  fingerprintMae,
  fingerprintPng,
} from '../tools/probe/visualFingerprint.mjs'

/** @param {number} r @param {number} g @param {number} b */
function solidPng(r, g, b) {
  const png = new PNG({ width: 96, height: 48 })
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = r
    png.data[i + 1] = g
    png.data[i + 2] = b
    png.data[i + 3] = 255
  }
  return PNG.sync.write(png)
}

/** @param {number} width @param {number} height */
function grayPng(width, height) {
  const png = new PNG({ width, height })
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 100
    png.data[i + 1] = 100
    png.data[i + 2] = 100
    png.data[i + 3] = 255
  }
  return png
}

test('视觉指纹：固定 96×96×RGB 均值+范围，尺寸随截图记录，颜色不被灰度压掉', () => {
  const shot = fingerprintPng(solidPng(255, 0, 0))
  assert.equal(shot.width, 96)
  assert.equal(shot.height, 48)
  const fp = Buffer.from(shot.fp, 'base64')
  assert.equal(fp.length, FP_SIZE * FP_SIZE * FP_CHANNELS)
  assert.deepEqual([fp[0], fp[1], fp[2]], [255, 0, 0])
})

test('视觉指纹：同亮度不同颜色也能被 MAE 抓住', () => {
  // 红与暗绿亮度接近（0.2126×255 ≈ 0.7152×76），旧灰度指纹几乎分不出。
  const red = fingerprintPng(solidPng(255, 0, 0))
  const green = fingerprintPng(solidPng(0, 76, 0))
  assert.ok(fingerprintMae(red.fp, green.fp) > 2.5)
})

test('视觉指纹：同图 MAE 为 0，明显色差超过默认阈值', () => {
  const red = fingerprintPng(solidPng(255, 0, 0))
  const red2 = fingerprintPng(solidPng(255, 0, 0))
  const blue = fingerprintPng(solidPng(0, 0, 255))
  assert.equal(fingerprintMae(red.fp, red2.fp), 0)
  assert.ok(fingerprintMae(red.fp, blue.fp) > 2.5)
})

test('视觉指纹：单块局部变色被块最大误差抓住，而全局 MAE 几乎不动', () => {
  const gray = grayPng(64, 64)
  const dot = grayPng(64, 64)
  const i = (10 * 64 + 10) * 4
  dot.data[i] = 255
  dot.data[i + 1] = 0
  dot.data[i + 2] = 0
  const a = fingerprintPng(PNG.sync.write(gray))
  const b = fingerprintPng(PNG.sync.write(dot))
  assert.ok(fingerprintMae(a.fp, b.fp) < 2.5)
  assert.ok(fingerprintBlockMax(a.fp, b.fp) > 40)
})

test('视觉指纹：1px 细线被 min/max 通道抓住，即使块均值几乎不变', () => {
  const gray = grayPng(96, 96)
  const line = grayPng(96, 96)
  for (let x = 0; x < 96; x++) {
    const i = (40 * 96 + x) * 4
    line.data[i] = 0
    line.data[i + 1] = 0
    line.data[i + 2] = 0
  }
  const a = fingerprintPng(PNG.sync.write(gray))
  const b = fingerprintPng(PNG.sync.write(line))
  assert.ok(fingerprintMae(a.fp, b.fp) < 2.5, '整图平均差应被大面积背景稀释')
  assert.ok(fingerprintBlockMax(a.fp, b.fp) > 40, '1px 黑线应把块内最小值拉到 0')
})

test('视觉指纹：损坏或缺失指纹返回 Infinity，不会误判通过', () => {
  assert.equal(fingerprintMae('', ''), Number.POSITIVE_INFINITY)
  assert.equal(fingerprintMae('bad', 'bad'), Number.POSITIVE_INFINITY)
  assert.equal(fingerprintBlockMax('', ''), Number.POSITIVE_INFINITY)
})
