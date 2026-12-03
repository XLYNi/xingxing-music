import assert from 'node:assert/strict'
import test from 'node:test'
import { ASPECT_TOLERANCE, diffBaselines } from '../tools/probe/visualBaseline.mjs'

const fp = (value) => Buffer.alloc(96 * 96 * 9, value).toString('base64')
const shot = (name, overrides = {}) => ({
  name,
  hash: `${name}-hash`,
  width: 100,
  height: 100,
  fp: fp(10),
  ...overrides,
})

test('相同指纹与同宽高比的不同 DPR 截图都通过', () => {
  const baseline = { shots: [shot('library')] }
  const same = diffBaselines(baseline, { shots: [shot('library')] })
  assert.deepEqual(same.failures, [])
  assert.equal(same.passes.length, 1)

  const scaled = diffBaselines(baseline, {
    shots: [shot('library', { width: 150, height: 150, hash: 'scaled' })],
  })
  assert.deepEqual(scaled.failures, [])
  assert.match(scaled.notes[0], /截图尺寸 100×100 → 150×150/)
})

test('宽高比变化、状态缺失与多余状态都失败', () => {
  const baseline = { shots: [shot('library')] }
  const distorted = diffBaselines(baseline, {
    shots: [shot('library', { width: 100 + Math.ceil(100 * ASPECT_TOLERANCE) + 2, height: 100 })],
  })
  assert.match(distorted.failures[0], /宽高比/)

  const missing = diffBaselines(baseline, { shots: [] })
  assert.match(missing.failures[0], /缺少这个状态/)

  const extra = diffBaselines(baseline, { shots: [shot('library'), shot('settings')] })
  assert.match(extra.failures[0], /基线里没有这个状态/)
})

test('指纹差异超过阈值失败，损坏指纹按无穷大处理', () => {
  const baseline = { shots: [shot('library', { hash: 'baseline' })] }
  const changed = diffBaselines(baseline, {
    shots: [shot('library', { hash: 'current', fp: fp(255) })],
  })
  assert.match(changed.failures[0], /MAE 245\.00 \/ 块最大 245（MAE > 2\.5，块最大 > 40）/)

  const broken = diffBaselines(baseline, {
    shots: [shot('library', { hash: 'broken', fp: 'not-a-fingerprint' })],
  })
  assert.match(broken.failures[0], /MAE ∞ \/ 块最大 ∞/)
})

test('全局 MAE 很低但单块剧变仍然失败', () => {
  const base = Buffer.alloc(96 * 96 * 9, 100)
  const dot = Buffer.from(base)
  dot[0] = 255
  dot[1] = 0
  dot[2] = 0
  const baseline = { shots: [shot('library', { hash: 'baseline', fp: base.toString('base64') })] }
  const current = {
    shots: [shot('library', { hash: 'current', fp: dot.toString('base64') })],
  }
  const result = diffBaselines(baseline, current)
  assert.equal(result.failures.length, 1)
  assert.match(result.failures[0], /MAE 0\.0[0-9] \/ 块最大 155（块最大 > 40）/)
})
