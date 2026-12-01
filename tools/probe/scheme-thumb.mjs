/* 验证滚动条拇指只跟应用主题、不跟系统配色：同一页面在 OS 浅色 / OS 深色 两种模拟下各截一张，两张应完全一致（差异≈0） */
import fs from 'node:fs'
import http from 'node:http'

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
await send('Runtime.enable', {})
const ev = async (expr) =>
  (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result
    ?.result?.value
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await ev(
  `(() => { const el=[...document.querySelectorAll('.side-nav .nav-item')].find(e=>e.textContent.trim()==='本地曲库'); if(el) el.click() })()`,
)
await sleep(1200)
console.log(
  'OS 配色初始 =',
  await ev(`matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'`),
)
console.log(
  '应用主题 =',
  await ev(`document.documentElement.dataset.theme || '(未设)'`),
  '/ ink =',
  await ev(`document.documentElement.dataset.ink || '(未设)'`),
)

const shot = async (name) => {
  const r = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width: 1113, height: 751, scale: 1 },
  })
  fs.writeFileSync(`_probe/${name}.png`, Buffer.from(r.result.data, 'base64'))
}

await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
await sleep(900)
await shot('sb-os-light')
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
await sleep(900)
await shot('sb-os-dark')
console.log('OS 深色模拟生效 =', await ev(`matchMedia('(prefers-color-scheme: dark)').matches`))
await send('Emulation.setEmulatedMedia', { features: [] })
ws.close()
console.log('saved _probe/sb-os-light.png / sb-os-dark.png')
