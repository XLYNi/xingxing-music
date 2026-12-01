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
// 找到 GL 画布（z-index 2147483000 的那个）
const sel = `[...document.querySelectorAll('canvas')].find(c => getComputedStyle(c).zIndex === '2147483000')`
await ev(`window.__glc = ${sel}`)
console.log('gl canvas =', await ev(`!!window.__glc`))
await sleep(300)
await shot('_probe/gl-on.png')
await ev(`window.__glc.style.visibility = 'hidden'`)
await sleep(300)
await shot('_probe/gl-off.png')
await ev(`window.__glc.style.visibility = ''`)
await sleep(200)
console.log('done')
ws.close()
