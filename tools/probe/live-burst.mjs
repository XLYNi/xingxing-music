/* 实时连拍：真实点击封面后立刻连续截图，看的是 CSS 过渡 + GL 一起走的真实时序。钉帧（cap4）只能验形状，验不了 sheet 透明度这类 CSS 时间轴。 */
import fs from 'node:fs'
const outDir = '_probe/live'
fs.mkdirSync(outDir, { recursive: true })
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
const click = async (sel) => {
  const r = await ev(
    `(() => { const e = document.querySelector('${sel}'); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left+b.width/2), Math.round(b.top+b.height/2)] })()`,
  )
  if (!r) return false
  for (const t of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type: t, x: r[0], y: r[1], button: 'left', clickCount: 1 })
  return true
}
// 复位：如果已在播放页，先收起
if (await ev(`!!document.querySelector('.stage-sheet')`)) {
  await ev(
    `(() => { const b=[...document.querySelectorAll('.stage-sheet button')].find(e=>e.textContent.trim()==='收起'); b && b.click(); })()`,
  )
  await sleep(1600)
}
await sleep(400)
const t0 = Date.now()
await click('.bar-cover')
const stamps = []
for (let i = 0; i < 26; i++) {
  const t = Date.now() - t0
  await shot(`${outDir}/f${String(i).padStart(2, '0')}-${t}ms.png`)
  stamps.push(t)
}
console.log('frames:', stamps.join(' '))
console.log('sheet now =', await ev(`!!document.querySelector('.stage-sheet')`))
ws.close()
