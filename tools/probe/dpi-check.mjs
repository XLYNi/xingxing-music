/*
 * 高 DPI 巡检：同一套 UI 在 dsf 1 / 1.25 / 1.5 / 2 下
 * ①量关键框体的边框宽度与设备像素对齐情况（1px 边落在非整数设备像素上就会发虚）
 * ②各截一张，肉眼核对细线与圆角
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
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

await ev(
  `(() => { const el=[...document.querySelectorAll('.side-nav .nav-item')].find(e=>e.textContent.trim()==='本地曲库'); if(el) el.click() })()`,
)
await sleep(1000)

const TARGETS = ['.side-nav', '.playerbar', '.content-head', '.nav-item', '.bar-cover', '.content']

for (const dsf of [1, 1.25, 1.5, 2]) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1113,
    height: 751,
    deviceScaleFactor: dsf,
    mobile: false,
  })
  await sleep(900)
  const r = await ev(`(() => {
    const dsf = window.devicePixelRatio
    const out = []
    for (const sel of ${JSON.stringify(TARGETS)}) {
      const el = document.querySelector(sel)
      if (!el) { out.push({ sel, missing: true }); continue }
      const b = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      // 边框宽度按四边取，只有非 0 的才算
      const bw = [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].map((v) => parseFloat(v) || 0)
      const devEdges = [b.x, b.y, b.right, b.bottom].map((v) => v * dsf)
      const offGrid = devEdges.filter((v) => Math.abs(v - Math.round(v)) > 0.02).map((v) => Number(v.toFixed(2)))
      out.push({ sel, dsf, border: bw, radius: cs.borderRadius, edgeDev: devEdges.map((v) => Number(v.toFixed(2))), offGrid })
    }
    return out
  })()`)
  console.log(`— dsf ${dsf} —`)
  for (const x of r) {
    if (x.missing) {
      console.log(`  ${x.sel} 不存在`)
      continue
    }
    console.log(
      `  ${x.sel.padEnd(14)} border=[${x.border}] radius=${x.radius} 设备边界=${JSON.stringify(x.edgeDev)} 离格=${JSON.stringify(x.offGrid)}`,
    )
  }
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 80, width: 420, height: 300, scale: 1 },
  })
  fs.writeFileSync(`_probe/dpi-${String(dsf).replace('.', '_')}.png`, Buffer.from(shot.result.data, 'base64'))
}

await send('Emulation.clearDeviceMetricsOverride', {})
ws.close()
console.log('saved _probe/dpi-1.png / dpi-1_25.png / dpi-1_5.png / dpi-2.png')
