import fs from 'node:fs'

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
const shot = async (f) => {
  const a = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(f, Buffer.from(a.result.data, 'base64'))
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const hasSheet = () => ev('!!document.querySelector(".stage-sheet")')

async function click(sel) {
  const r = await ev(
    `(() => { const e = document.querySelector('${sel}'); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)] })()`,
  )
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 })
  }
  return true
}

await ev('delete window.__stageBgCache')
if (await hasSheet()) {
  // 用「收起」按钮退场。别点 .stage-sheet 的几何中心 —— 那儿是唱片，会把页面点歪
  await ev(
    `(() => { const b=[...document.querySelectorAll('.stage-sheet button')].find(e=>e.textContent.trim()==='收起'); b && b.click(); return !!b })()`,
  )
  await sleep(1400)
}
if (!(await hasSheet())) {
  const ok = await click('.bar-cover')
  await sleep(1500)
  if (!(await hasSheet())) {
    await click('.bar-info')
    await sleep(600)
  }
}
for (let i = 0; i < 25; i++) {
  if (await ev('!!(window.__stageGL && window.__stageGL.bg)')) break
  await sleep(300)
}
console.log('open =', await hasSheet(), 'bg =', await ev('!!(window.__stageGL && window.__stageGL.bg)'))
if (!(await hasSheet())) {
  ws.close()
  process.exit(1)
}
for (const t of process.argv[2] ? process.argv[2].split(',').map(Number) : [0.62, 0.7, 0.85, 0.95]) {
  await ev('window.__stagePaint && window.__stagePaint(' + t + ')')
  await sleep(300)
  await shot('_probe/p-' + String(t).replace('.', '').padStart(3, '0') + '.png')
}
console.log('done')
ws.close()
