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
const send = (m, p) =>
  new Promise((r) => {
    const id = ++seq
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method: m, params: p }))
  })
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
const ev = async (x) =>
  (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result
    ?.value
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const shot = async (f) => {
  const a = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(f, Buffer.from(a.result.data, 'base64'))
}
await ev(
  `window.__s=document.querySelector('.stage-sheet'); window.__s.style.backdropFilter='none'; window.__s.style.webkitBackdropFilter='none'`,
)
await sleep(300)
await shot('_probe/no-backdrop.png')
await ev(`window.__s.style.backdropFilter=''; window.__s.style.webkitBackdropFilter=''`)
await ev(`window.__s.style.backgroundColor='#fff'`)
await sleep(300)
await shot('_probe/opaque-sheet.png')
await ev(`window.__s.style.backgroundColor=''`)
console.log('done')
ws.close()
