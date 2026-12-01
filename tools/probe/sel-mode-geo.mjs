/* 进「播放队列」→ 点「批量管理」→ 截图并量出行尾三列（勾选框 / 行尾槽 / 时长列）的几何 */
import fs from 'node:fs'
import http from 'node:http'

const OUT = process.argv[2] || '_probe/selmode.png'
const get = (u) =>
  new Promise((res, rej) => {
    http
      .get(u, (r) => {
        let b = ''
        r.on('data', (c) => {
          b += c
        })
        r.on('end', () => res(b))
      })
      .on('error', rej)
  })
const list = JSON.parse(await get('http://127.0.0.1:9222/json/list'))
const page = list.find((p) => p.type === 'page' && p.url.includes('5173'))
if (!page) throw new Error('找不到 dev 页面')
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
const ev = async (expr) =>
  (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result
    ?.result?.value
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await ev(
  `(() => { const el=[...document.querySelectorAll('.side-nav .nav-item')].find(e=>e.textContent.trim()==='播放队列'); if(el) el.click() })()`,
)
await sleep(900)
const clicked = await ev(`(() => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '批量管理')
  if (!btn) return 'no-btn'
  btn.click(); return 'ok'
})()`)
await sleep(900)

const geo = await ev(`(() => {
  const rows = [...document.querySelectorAll('.track-row')].slice(0, 2)
  return rows.map(r => {
    const kids = [...r.children].map(c => {
      const b = c.getBoundingClientRect()
      const cls = c.className && typeof c.className === 'string' ? c.className : ''
      return { cls, x: Math.round(b.x), w: Math.round(b.width) }
    })
    return { w: Math.round(r.getBoundingClientRect().width), kids }
  })
})()`)

const shot = await send('Page.captureScreenshot', { format: 'png' })
fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'))
console.log('批量管理按钮 =', clicked)
console.log(JSON.stringify(geo, null, 1))
console.log('saved', OUT)
ws.close()
