import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createLyricsDragState, stepLyricsDrag } = require('../electron/lib/lyrics-drag.cjs')

const workArea = { x: 0, y: 0, width: 1920, height: 1080 }

test('createLyricsDragState：按窗口尺寸算工作区内的最大坐标，保留尺寸与锚点', () => {
  const state = createLyricsDragState({
    bounds: { x: 100, y: 200, width: 640, height: 132 },
    cursor: { x: 1000, y: 1000 },
    workArea,
  })
  assert.equal(state.x, 100)
  assert.equal(state.y, 200)
  assert.equal(state.width, 640)
  assert.equal(state.height, 132)
  assert.equal(state.cursorX, 1000)
  assert.equal(state.cursorY, 1000)
  assert.equal(state.minX, 0)
  assert.equal(state.maxX, 1280)
  assert.equal(state.maxY, 948)
  assert.equal(state.lastX, 100)
  assert.equal(state.lastY, 200)
})

test('stepLyricsDrag：普通移动按光标位移平移，不修改原 state', () => {
  const state = createLyricsDragState({
    bounds: { x: 100, y: 200, width: 640, height: 132 },
    cursor: { x: 1000, y: 1000 },
    workArea,
  })
  const next = stepLyricsDrag(state, { x: 1050, y: 1030 })
  assert.equal(next.moved, true)
  assert.equal(next.x, 150)
  assert.equal(next.y, 230)
  assert.equal(next.state.lastX, 150)
  assert.equal(next.state.lastY, 230)
  assert.equal(next.state.cursorX, 1000)
  assert.equal(state.x, 100)

  const idle = stepLyricsDrag(next.state, { x: 1050, y: 1030 })
  assert.equal(idle.moved, false)
  assert.equal(idle.x, 150)
  assert.equal(idle.y, 230)
})

test('stepLyricsDrag：撞右边缘后重锚，光标退回时窗口立即跟随', () => {
  const state = createLyricsDragState({
    bounds: { x: 1200, y: 200, width: 640, height: 132 },
    cursor: { x: 1000, y: 1000 },
    workArea,
  })
  const clamped = stepLyricsDrag(state, { x: 1200, y: 1000 })
  assert.equal(clamped.x, 1280)
  assert.equal(clamped.state.cursorX, 1200)

  const still = stepLyricsDrag(clamped.state, { x: 1200, y: 1000 })
  assert.equal(still.moved, false)
  assert.equal(still.x, 1280)

  const retreat = stepLyricsDrag(still.state, { x: 1100, y: 1000 })
  assert.equal(retreat.moved, true)
  assert.equal(retreat.x, 1180)
})

test('stepLyricsDrag：撞左/上边缘后重锚，负坐标不会越界', () => {
  const state = createLyricsDragState({
    bounds: { x: 40, y: 30, width: 640, height: 132 },
    cursor: { x: 500, y: 500 },
    workArea,
  })
  const clamped = stepLyricsDrag(state, { x: 300, y: 300 })
  assert.equal(clamped.x, 0)
  assert.equal(clamped.y, 0)
  assert.equal(clamped.state.cursorX, 300)
  assert.equal(clamped.state.cursorY, 300)

  const retreat = stepLyricsDrag(clamped.state, { x: 320, y: 320 })
  assert.equal(retreat.x, 20)
  assert.equal(retreat.y, 20)
})

test('stepLyricsDrag：小数坐标四舍五入，尺寸原样保留', () => {
  const state = createLyricsDragState({
    bounds: { x: 0, y: 0, width: 640, height: 132 },
    cursor: { x: 10.2, y: 10.2 },
    workArea,
  })
  const next = stepLyricsDrag(state, { x: 20.9, y: 20.9 })
  assert.equal(next.x, 11)
  assert.equal(next.y, 11)
  assert.equal(next.state.width, 640)
  assert.equal(next.state.height, 132)
})
