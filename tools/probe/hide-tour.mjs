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
const hide = async (sel, file) => {
  const ok = await ev(
    `(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; window.__t=e; window.__prev=e.style.visibility; e.style.visibility='hidden'; return true })()`,
  )
  if (!ok) {
    console.log(sel, 'NOT FOUND')
    return
  }
  await sleep(260)
  await shot(file)
  await ev(`window.__t.style.visibility = window.__prev`)
  console.log(sel, '->', file)
}
await hide('.stage-sheet', '_probe/hide-sheet.png')
await hide('.stage', '_probe/hide-stage-inner.png')
await hide('.stage-blob', '_probe/hide-blob.png')
await hide('.stage-bar-rim', '_probe/hide-rim.png')
console.log('done')
ws.close()
