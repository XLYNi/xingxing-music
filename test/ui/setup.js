import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// jsdom 不实现媒体查询/尺寸观察器；组件只在挂载时读取，给稳定空实现即可。
// 注意 spring.js 直接引用全局 matchMedia，而不只是 window.matchMedia；两处必须同时补。
const matchMediaMock = vi.fn().mockImplementation((query) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
}))
Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: matchMediaMock })
vi.stubGlobal('matchMedia', matchMediaMock)
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})
