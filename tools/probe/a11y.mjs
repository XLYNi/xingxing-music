/*
 * 无障碍巡检：在真实 Electron 渲染层里注入 axe-core，对页面级状态跑 WCAG 2.1 A/AA 规则。
 *
 * 与视觉基线分开：视觉基线管「长得对」，这里管「读得出、摸得到」——名字、角色、
 * 对比度、焦点顺序。serious / critical 一律判失败；moderate / minor 只打印，
 * 避免玻璃表面带来的个别提示把门卡死。
 *
 * 入口：npm run test:a11y（scripts/visual-electron.cjs --a11y 负责起 Vite + Electron）
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..', '..')
const axeSource = fs.readFileSync(path.join(root, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8')
const BLOCKING = new Set(['serious', 'critical'])

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((t) => t.type === 'page' && String(t.url).includes('5173'))
if (!page) {
  console.error('[a11y] 找不到 5173 页面 target')
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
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
await new Promise((r) => ws.addEventListener('open', r, { once: true }))

const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  return r.result?.result?.value
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await send('Page.bringToFront')
await ev('window.focus()')
await ev(axeSource)
if (!(await ev('typeof axe !== "undefined"'))) {
  console.error('[a11y] axe-core 注入失败')
  process.exit(1)
}

async function clickRect(rect) {
  if (!rect) return false
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: rect[0], y: rect[1], button: 'left', clickCount: 1 })
  }
  await sleep(500)
  return true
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

/** 单次审计：只回传可序列化的违规摘要，避免 axe 结果里的循环引用。 */
async function audit(label) {
  const raw = await ev(`axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    resultTypes: ['violations'],
  }).then(r => r.violations.map(v => ({
    id: v.id,
    impact: v.impact || 'minor',
    nodes: v.nodes.length,
    targets: v.nodes.slice(0, 3).map(n => n.target.join(' ')),
  })))`)
  const list = Array.isArray(raw) ? raw : []
  const blocking = list.filter((v) => BLOCKING.has(v.impact))
  const tag = blocking.length ? 'FAIL' : 'ok'
  console.log(`[a11y] ${label}: ${tag}（${list.length} 条违规，其中阻断 ${blocking.length}）`)
  for (const v of list) {
    console.log(`  - ${v.impact.padEnd(8)} ${v.id} ×${v.nodes}  ${v.targets.join(' | ')}`)
  }
  return blocking
}

const blocking = []
const state = (label, found) => blocking.push(...found.map((v) => ({ ...v, state: label })))

console.log('nav library =', await clickNav('本地曲库'))
await sleep(1200)
await waitFor('.side-nav')
state('library', await audit('library'))

console.log('nav settings =', await clickNav('设置'))
await sleep(900)
await waitFor('.settings-list', 5000)
state('settings', await audit('settings'))

await runSearch('Smoke Tone')
await sleep(900)
state('search', await audit('search'))

console.log('nav queue =', await clickNav('播放队列'))
await sleep(900)
await waitFor('.content-head', 5000)
state('queue', await audit('queue'))

// 强制配色：Windows 高对比度下所有玻璃表面都会退成系统色，名字与轮廓必须仍在。
console.log('nav library (forced colors) =', await clickNav('本地曲库'))
await sleep(900)
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'forced-colors', value: 'active' }],
})
await sleep(600)
state('forced-colors', await audit('forced-colors'))
await send('Emulation.setEmulatedMedia', { features: [] })

// 放大对比度偏好：文字与描边被加强，不能出现互相吃掉的边框。
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-contrast', value: 'more' }],
})
await sleep(600)
state('contrast-more', await audit('contrast-more'))
await send('Emulation.setEmulatedMedia', { features: [] })

ws.close()

if (blocking.length) {
  console.error(`[a11y] 失败：${blocking.length} 条 serious/critical 违规`)
  for (const v of blocking) console.error(`  - ${v.state}: ${v.impact} ${v.id} ×${v.nodes}`)
  process.exit(1)
}
console.log('[a11y] 通过：无 serious/critical 违规')
