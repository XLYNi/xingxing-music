/*
 * 区域样式指纹：把某个屏幕矩形里所有元素的**全量** computed 值取出来，带 DOM 路径。用途：像素比对出现小差异、又不知道是哪个属性在变时，用它把范围钉死到具体元素+属性。只取命中区域的元素，
 * 所以不会被页面其他地方的动画/异步内容带偏。用法：node tools/probe/region-fp.mjs <out.json> <css 左> <css 上> <css 右> <css 下>
 * [导航文字] [theme] [transparency]
 */
import fs from 'node:fs'

const [out, l, t, r, b] = [process.argv[2], ...process.argv.slice(3, 7).map(Number)]
const navTo = process.argv[7] || '本地曲库'
const theme = process.argv[8] || 'light'
const transp = process.argv[9] || 'clear'
if (!out || Number.isNaN(l)) {
  console.error('用法: region-fp.mjs <out.json> <left> <top> <right> <bottom> [nav] [theme] [transparency]')
  process.exit(1)
}

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((x) => x.type === 'page' && String(x.url).includes('5173'))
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
  new Promise((res) => {
    const id = ++seq
    pending.set(id, res)
    ws.send(JSON.stringify({ id, method, params }))
  })
await new Promise((res) => ws.addEventListener('open', res, { once: true }))
const ev = async (expr) => {
  const rr = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  return rr.result?.result?.value
}
const sleep = (ms) => new Promise((res) => setTimeout(res, ms))

await ev(`(() => {
  const el = [...document.querySelectorAll('.side-nav .nav-item')].find(e => e.textContent.trim() === ${JSON.stringify(navTo)})
  if (el) el.click()
})()`)
await sleep(800)
await ev(`(() => {
  document.documentElement.dataset.theme = ${JSON.stringify(theme)};
  document.documentElement.dataset.transparency = ${JSON.stringify(transp)};
})()`)
await sleep(4200)

const data = await ev(`(() => {
  /* React 可能在等待期间把 data-theme 重置回自身状态，采集前再钉一次，并回读确认 */
  document.documentElement.dataset.theme = ${JSON.stringify(theme)}
  document.documentElement.dataset.transparency = ${JSON.stringify(transp)}
  const R = { l: ${l}, t: ${t}, r: ${r}, b: ${b} }
  const path = (el) => {
    const parts = []
    while (el && el.nodeType === 1) {
      let i = 0, s = el
      while ((s = s.previousElementSibling)) i++
      parts.unshift(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '') + '[' + i + ']')
      el = el.parentElement
    }
    return parts.slice(-6).join(' > ')
  }
  const out = {}
  for (const el of document.querySelectorAll('body *')) {
    const bb = el.getBoundingClientRect()
    if (bb.width === 0 && bb.height === 0) continue
    if (bb.right < R.l || bb.left > R.r || bb.bottom < R.t || bb.top > R.b) continue
    const cs = getComputedStyle(el)
    const p = {}
    for (let i = 0; i < cs.length; i++) { const k = cs[i]; p[k] = cs.getPropertyValue(k) }
    out[path(el)] = p
  }
  return out
})()`)

fs.writeFileSync(out, JSON.stringify(data))
const applied = await ev(
  `document.documentElement.dataset.theme + ' / ' + document.documentElement.dataset.transparency + ' / --lg-line=' + getComputedStyle(document.documentElement).getPropertyValue('--lg-line').trim()`,
)
console.log('saved', out, '元素数 =', Object.keys(data).length, '| 实际状态:', applied)
ws.close()
