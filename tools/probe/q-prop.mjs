/* 读某个选择器命中元素的若干计算属性（默认查 .soft-btn 的 transition） */
import fs from 'node:fs'
import http from 'node:http'

const SEL = process.argv[2] || '.soft-btn'
const PROPS = (process.argv[3] || 'transition,transition-duration').split(',')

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
const ev = async (expr) =>
  (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result
    ?.result?.value

const out = await ev(`(() => {
  const els = [...document.querySelectorAll(${JSON.stringify(SEL)})].slice(0, 3)
  return els.map((el) => {
    const cs = getComputedStyle(el)
    const o = { text: (el.textContent || '').trim().slice(0, 12) }
    for (const p of ${JSON.stringify(PROPS)}) o[p] = cs.getPropertyValue(p)
    return o
  })
})()`)
console.log(JSON.stringify(out, null, 1))
ws.close()
