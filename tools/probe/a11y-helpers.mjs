/*
 * 无障碍巡检的 CDP 连接与页面操作原语。
 *
 * a11y.mjs 只负责“在哪些状态、按什么顺序审计”；连接、求值、点击、等待、
 * 键盘模拟这些可复用动作都放在这里，避免状态脚本重新长回 450 行以上。
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..', '..')
const axeSource = fs.readFileSync(path.join(root, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8')

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 每个 CDP target 一个连接：主窗口一个，桌面歌词窗另开一个。 */
export function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
    }
  })
  const send = (method, params) =>
    new Promise((r) => {
      const id = ++seq
      pending.set(id, r)
      ws.send(JSON.stringify({ id, method, params }))
    })
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    const exception = r.result?.exceptionDetails
    if (exception) {
      // CDP 不会把页面异常当成 Promise reject；不显式检查就会把 "axe is not defined"
      // 这类错误读成 undefined，最终变成 0 违规的假通过。
      const detail = exception.exception?.description || exception.text || '页面表达式抛错'
      throw new Error(`[a11y] Runtime.evaluate 失败：${detail.split('\n')[0]}`)
    }
    return r.result?.result?.value
  }
  return { ws, send, ev, ready: new Promise((r) => ws.addEventListener('open', r, { once: true })) }
}

/**
 * axe 只注入一次并不安全：Vite 依赖优化或首屏导航可能重载页面，注入的脚本会丢。
 * 每个状态审计前自检一次，缺了就重新注入；仍缺则硬失败，绝不把“没跑”读成“通过”。
 * @param {ReturnType<typeof connect>} client
 */
export async function ensureAxe(client) {
  if (await client.ev('typeof axe !== "undefined"')) return
  await client.ev(axeSource)
  if (!(await client.ev('typeof axe !== "undefined"'))) {
    throw new Error('[a11y] axe-core 注入失败：页面重载后仍找不到 axe，审计结果不可信')
  }
}

/**
 * 把 CDP send/ev 包装成页面动作。所有坐标点击都走真实鼠标事件，
 * 和用户操作共享同一套命中测试，不直接调用 DOM click。
 * @param {{ send: (method: string, params?: Record<string, unknown>) => Promise<unknown>, ev: (expr: string) => Promise<unknown> }} client
 */
export function createPageActions(client) {
  const { send, ev } = client

  async function clickRect(rect) {
    if (!rect) return false
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: rect[0], y: rect[1], button: 'left', clickCount: 1 })
    }
    await sleep(500)
    return true
  }

  async function rectOf(sel) {
    return ev(`(() => {
      const e = document.querySelector('${sel}')
      if (!e) return null
      const b = e.getBoundingClientRect()
      return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)]
    })()`)
  }

  async function clickSel(sel) {
    return clickRect(await rectOf(sel))
  }

  async function clickNav(text) {
    const r = await ev(`(() => {
      const items = [...document.querySelectorAll('.side-nav .nav-item, .side-nav button')]
      const el = items.find(e => e.textContent.trim() === '${text}')
      if (!el) return null
      const b = el.getBoundingClientRect()
      return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)]
    })()`)
    return clickRect(r)
  }

  /** 在指定容器里按可见文字点一个按钮；用于弹层内部动作，避免坐标落到装饰层上。 */
  async function clickTextIn(sel, text) {
    const ok = await ev(`(() => {
      const root = document.querySelector('${sel}')
      if (!root) return false
      const el = [...root.querySelectorAll('button, [role=button]')].find(e => e.textContent.trim().includes('${text}'))
      if (!el) return false
      el.click()
      return true
    })()`)
    await sleep(500)
    return ok
  }

  async function rightClickSel(sel) {
    const r = await rectOf(sel)
    if (!r) return false
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', {
        type,
        x: r[0],
        y: r[1],
        button: 'right',
        buttons: type === 'mousePressed' ? 2 : 0,
        clickCount: 1,
      })
    }
    await sleep(700)
    return true
  }

  async function pressEscape() {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    }
    await sleep(400)
  }

  async function waitFor(sel, ms = 6000) {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      if (await ev(`!!document.querySelector('${sel}')`)) return true
      await sleep(200)
    }
    return false
  }

  async function runSearch(keyword) {
    const ok = await ev(`(() => {
      const form = document.querySelector('.global-search')
      const input = form?.querySelector('input')
      if (!form || !input) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter.call(input, ${JSON.stringify(keyword)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      form.requestSubmit()
      return true
    })()`)
    if (!ok) throw new Error('找不到全局搜索框')
    await sleep(700)
    const t0 = Date.now()
    while (Date.now() - t0 < 20000) {
      if (await ev(`!document.querySelector('.global-search')?.getAttribute('aria-busy')`)) break
      await sleep(250)
    }
    await waitFor('.content-head', 5000)
  }

  async function hasCurrentTrack() {
    return ev(`(() => {
      const title = document.querySelector('.bar-title')?.textContent?.trim() || ''
      return !!title && !title.includes('未播放') && !!document.querySelector('.bar-cover-btn')
    })()`)
  }

  async function ensureCurrentTrack() {
    if (await hasCurrentTrack()) return true
    const clicked = await ev(`(() => {
      const row = document.querySelector('.track-row')
      if (!row) return false
      const hit = row.querySelector('.track-row-hit') || row
      hit.click()
      return true
    })()`)
    if (!clicked) return false
    const t0 = Date.now()
    while (Date.now() - t0 < 6000) {
      if (await hasCurrentTrack()) return true
      await sleep(200)
    }
    return false
  }

  async function openStage() {
    if (!(await ensureCurrentTrack())) throw new Error('没有可播放曲目，无法巡检舞台')
    if (await ev('!!document.querySelector(".stage-sheet")')) return true
    await clickSel('.bar-cover-btn')
    return waitFor('.stage-sheet', 5000)
  }

  return {
    clickRect,
    rectOf,
    clickSel,
    clickNav,
    clickTextIn,
    rightClickSel,
    pressEscape,
    waitFor,
    runSearch,
    hasCurrentTrack,
    ensureCurrentTrack,
    openStage,
  }
}
