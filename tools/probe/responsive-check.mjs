/*
 * 响应式分支检查：reduced-motion 与矮窗 / 窄窗媒体查询
 * A) 模拟 prefers-reduced-motion: reduce → 动效时长应归 0
 * B) 模拟 900×600 / 860×560 视口 → 截取矮窗形态，检查是否错位或溢出
 */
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

const probe = async (label) => {
  const vals = await ev(`(() => {
    const root = document.documentElement
    const cs = getComputedStyle(root)
    const dur = ['--ios-dur-press','--ios-dur-hover','--ios-dur-control','--ios-dur-sheet'].map(n => n + '=' + cs.getPropertyValue(n).trim())
    const btn = document.querySelector('.soft-btn')
    const bd = btn ? getComputedStyle(btn).transitionDuration : '(no .soft-btn)'
    const sheet = document.querySelector('.stage-sheet')
    const sd = sheet ? getComputedStyle(sheet).transitionDuration : '(no sheet)'
    return { dur: dur.join(' '), softBtnDur: bd, viewport: [root.clientWidth, root.clientHeight] }
  })()`)
  console.log(label, JSON.stringify(vals))
  return vals
}

console.log('— 基线（正常动效）—')
await probe('正常')
console.log('— 模拟 prefers-reduced-motion: reduce —')
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
await sleep(600)
await probe('reduced')
await send('Emulation.setEmulatedMedia', { features: [] })
await sleep(600)

console.log('— 窄窗/矮窗 —')
for (const [w, h] of [
  [900, 600],
  [860, 560],
]) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: w,
    height: h,
    deviceScaleFactor: 1.5,
    mobile: false,
  })
  await sleep(1000)
  const metric = await ev(`(() => {
    const bar = document.querySelector('.playerbar').getBoundingClientRect()
    const side = document.querySelector('.sidebar')?.getBoundingClientRect()
    const content = document.querySelector('.content')?.getBoundingClientRect()
    const overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth
    const navLast = (() => { const items=[...document.querySelectorAll('.side-nav .nav-item')]; const l=items[items.length-1]; return l ? Math.round(l.getBoundingClientRect().bottom) : null })()
    return { vp: [document.documentElement.clientWidth, document.documentElement.clientHeight],
      bar: [Math.round(bar.x), Math.round(bar.y), Math.round(bar.width), Math.round(bar.height)],
      side: side ? [Math.round(side.width), Math.round(side.height)] : null,
      content: content ? [Math.round(content.width), Math.round(content.height)] : null,
      navLastBottom: navLast, docOverflowX: overflowX }
  })()`)
  console.log(`${w}x${h}`, JSON.stringify(metric))
  const r = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width: w, height: h, scale: 1 },
  })
  fs.writeFileSync(`_probe/small-${w}x${h}.png`, Buffer.from(r.result.data, 'base64'))
}
await send('Emulation.clearDeviceMetricsOverride', {})
ws.close()
console.log('saved _probe/small-900x600.png / small-860x560.png')
