import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  beginDragGhost,
  endDragGhost,
  hideNativeDragImage,
  installDragGhost,
} from '../../src/ui/dragGhost.js'

/** 读卡片当前的 translate3d 数值，方便断言“跟到哪儿了” */
function ghostPos() {
  const el = document.querySelector('.drag-ghost')
  if (!el) return null
  const m = /translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec(el.style.transform)
  return m ? [Number(m[1]), Number(m[2])] : null
}

const TRACK = { title: '雨天', artist: '孙燕姿', source: 'qq' }

describe('自绘拖拽预览的坐标来源', () => {
  const uninstall = installDragGhost()

  beforeEach(() => {
    endDragGhost(true)
  })

  afterAll(() => {
    endDragGhost(true)
    uninstall()
  })

  it('dragstart 按“捏住”的位置落卡片：抓行中央，指针就压在卡片正中', () => {
    beginDragGhost(TRACK, 300, 300, { fx: 0.5, fy: 0.5 })
    // 卡片 228×52（与行高 48 + 行距 4 一致），指针在正中 → 卡片左上角 = 指针 - (114, 26)
    expect(ghostPos()).toEqual([186, 274])
  })

  it('dragover 也能驱动卡片，并且 1:1 当帧到位', () => {
    beginDragGhost(TRACK, 300, 300, { fx: 0.5, fy: 0.5 })
    // 原生拖动里 dragover 才是随指针逐次派发的那一路，单靠 drag 会一顿一顿
    document.dispatchEvent(new MouseEvent('dragover', { clientX: 400, clientY: 500, bubbles: true }))
    // 不做插值：任何平滑都会让快速甩动时卡片落后指针几十像素
    expect(ghostPos()).toEqual([286, 474])
  })

  it('拖到窗口边缘时卡片留在视口内，不会被拖出去看不见', () => {
    beginDragGhost(TRACK, 100, 100)
    document.dispatchEvent(
      new MouseEvent('dragover', {
        clientX: window.innerWidth - 1,
        clientY: window.innerHeight - 1,
        bubbles: true,
      }),
    )
    expect(ghostPos()).toEqual([window.innerWidth - 228 - 8, window.innerHeight - 52 - 8])
  })

  it('指针拖出窗口后卡片停在原位，不会被按到左上角', () => {
    beginDragGhost(TRACK, 300, 300, { fx: 0.5, fy: 0.5 })
    const before = ghostPos()
    // 拖到窗口外时 Chromium 的 clientX/Y 会变成 0 或负数，若继续 clamp 就贴到左上角
    document.dispatchEvent(new MouseEvent('dragover', { clientX: -40, clientY: -10, bubbles: true }))
    expect(ghostPos()).toEqual(before)
    document.dispatchEvent(new MouseEvent('dragover', { clientX: 0, clientY: 0, bubbles: true }))
    expect(ghostPos()).toEqual(before)
    // 回到窗口内继续跟手
    document.dispatchEvent(new MouseEvent('dragover', { clientX: 500, clientY: 400, bubbles: true }))
    expect(ghostPos()).toEqual([386, 374])
  })

  it('平台拖影用 1×1 元素关掉，不能退回 canvas 快照', () => {
    const setDragImage = vi.fn()
    hideNativeDragImage({ setDragImage })
    const node = setDragImage.mock.calls[0]?.[0]
    // canvas 在本内核里不一定被采纳，会静默退回「源元素快照」，一次拖动就有两份影子
    expect(node?.tagName).toBe('DIV')
    expect(node?.style.opacity).toBe('0')
    expect(document.body.contains(node)).toBe(true)
  })

  it('drop 之后卡片被收走，不会留在界面上', () => {
    beginDragGhost(TRACK, 200, 200)
    expect(ghostPos()).not.toBeNull()
    document.dispatchEvent(new MouseEvent('drop', { bubbles: true }))
    // 非立即收尾有 200ms 淡出
    return new Promise((resolve) => setTimeout(resolve, 260)).then(() => {
      expect(ghostPos()).toBeNull()
    })
  })
})
