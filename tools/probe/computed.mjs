/*
 * 计算样式快照：对指定选择器逐个取 getComputedStyle 全属性，落成 JSON。用途：CSS 合并这类改动，算出的样式表逐条相等才算等价，比截图更适合
 * 那些内容异步加载（推荐位、封面图）导致像素不可能一致的页面。用法：node <out.json> [页面导航文字]
 */
import fs from 'node:fs'

const out = process.argv[2] || '_probe/computed.json'
const navTo = process.argv[3] || '网易云'
const theme = process.argv[4] || ''
const transp = process.argv[5] || ''

const SELECTORS = [
  '.entry-cover',
  '.entry-cover-icon',
  '.entry-meta',
  '.entry-cover .entry-cover-title',
  '.entry-cover .entry-cover-sub',
  '.entry-open .ic',
  '.entry-open',
  '.scenario-card',
  '.scenario-card.tone-radio',
  '.scenario-card.tone-heart',
  '.scenario-card.tone-roam',
  '.scenario-card.tone-radar',
  '.scenario-card.tone-qishui',
  '.scenario-card.tone-qishuiscene',
  '.scenario-card.tone-hot',
  '.scenario-card.tone-fav',
  '.ctx-menu',
  '.player-settings-pop',
  '.body',
]

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((t) => t.type === 'page' && String(t.url).includes('5173'))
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
const clickNav = async (text) => {
  const r = await ev(`(() => {
    const items = [...document.querySelectorAll('.side-nav .nav-item, .side-nav button')]
    const el = items.find(e => e.textContent.trim() === ${JSON.stringify(text)})
    if (!el) return null
    const b = el.getBoundingClientRect()
    return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)]
  })()`)
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 })
  }
  await sleep(600)
  return true
}

console.log('nav', navTo, await clickNav(navTo))
if (theme || transp) {
  // 直接改 <html> 上的 data-* 属性，只为验证级联结果，不写回用户设置
  const expr =
    `(() => {` +
    (theme ? `document.documentElement.dataset.theme = ${JSON.stringify(theme)};` : '') +
    (transp ? `document.documentElement.dataset.transparency = ${JSON.stringify(transp)};` : '') +
    ` return document.documentElement.dataset.theme + '/' + document.documentElement.dataset.transparency })()`
  console.log('state =', await ev(expr))
}
await sleep(4200)

const data = await ev(`(() => {
  const sels = ${JSON.stringify(SELECTORS)}
  const out = {}
  for (const sel of sels) {
    let els = []
    try { els = [...document.querySelectorAll(sel)] } catch (e) { out[sel] = { error: 'bad selector' }; continue }
    if (!els.length) { out[sel] = { count: 0 }; continue }
    const el = els[0]
    const cs = getComputedStyle(el)
    const props = {}
    for (let i = 0; i < cs.length; i++) {
      const k = cs[i]
      props[k] = cs.getPropertyValue(k)
    }
    const b = el.getBoundingClientRect()
    out[sel] = {
      count: els.length,
      rect: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)],
      props,
    }
  }
  return out
})()`)

fs.writeFileSync(out, JSON.stringify(data, null, 2))
const n = Object.keys(data).filter((k) => data[k].count > 0).length
console.log('saved', out, 'selectors-with-elements =', n, 'of', SELECTORS.length)
ws.close()
