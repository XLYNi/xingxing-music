/* 污迹来源二分：逐个隐藏「覆盖该区域」的节点，看这块的平均亮度变不变。深色污迹 = 平均亮度被拉低；隐藏到谁之后亮度回到背景水平，谁就是源头。 */
import fs from 'node:fs'
import zlib from 'node:zlib'

function readPng(buf) {
  let p = 8,
    w = 0,
    h = 0,
    bitDepth = 0,
    colorType = 0
  const idat = []
  while (p < buf.length) {
    const len = buf.readUInt32BE(p)
    const type = buf.toString('ascii', p + 4, p + 8)
    const data = buf.slice(p + 8, p + 8 + len)
    if (type === 'IHDR') {
      w = data.readUInt32BE(0)
      h = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    p += 12 + len
  }
  const channels = colorType === 6 ? 4 : 3
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = w * channels
  const out = Buffer.alloc(h * stride)
  let prev = Buffer.alloc(stride),
    off = 0
  for (let y = 0; y < h; y++) {
    const filter = raw[off++]
    const line = raw.slice(off, off + stride)
    off += stride
    const cur = Buffer.from(line)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0
      const b = prev[x]
      const c = x >= channels ? prev[x - channels] : 0
      if (filter === 1) cur[x] = (cur[x] + a) & 255
      else if (filter === 2) cur[x] = (cur[x] + b) & 255
      else if (filter === 3) cur[x] = (cur[x] + ((a + b) >> 1)) & 255
      else if (filter === 4) {
        const pa = Math.abs(b - c),
          pb = Math.abs(a - c),
          pc = Math.abs(a + b - 2 * c)
        cur[x] = (cur[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255
      }
    }
    cur.copy(out, y * stride)
    prev = cur
  }
  return { w, h, channels, data: out }
}
const meanLum = (img) => {
  let s = 0,
    n = 0
  for (let i = 0; i < img.w * img.h; i++) {
    const o = i * img.channels
    s += img.data[o] * 0.299 + img.data[o + 1] * 0.587 + img.data[o + 2] * 0.114
    n++
  }
  return s / n
}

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
const clip = { x: 745, y: 545, width: 135, height: 145, scale: 1 }
const grab = async () => {
  const a = await send('Page.captureScreenshot', { format: 'png', clip })
  return meanLum(readPng(Buffer.from(a.result.data, 'base64')))
}
const base = await grab()

// 候选：与污迹框相交、且不是整屏容器的节点
const cands = await ev(`(() => {
  const box = { l: 745, t: 545, r: 880, b: 690 }
  const out = []
  const walk = (e, depth) => {
    if (depth > 9) return
    for (const c of e.children) {
      const b = c.getBoundingClientRect()
      const inter = !(b.right < box.l || b.left > box.r || b.bottom < box.t || b.top > box.b)
      const huge = b.width > 800 && b.height > 600
      if (inter && !huge) out.push(c)
      walk(c, depth + 1)
    }
  }
  walk(document.body, 0)
  window.__cands = out
  return out.length
})()`)
console.log('候选节点 =', cands, ' 基准亮度 =', base.toFixed(1))

const results = []
for (let i = 0; i < cands; i++) {
  const label = await ev(
    `(() => { const e = window.__cands[${i}]; return e.tagName + '.' + (typeof e.className === 'string' ? e.className : '') })()`,
  )
  await ev(`window.__cands[${i}].dataset.__hid = '1'; window.__cands[${i}].style.visibility = 'hidden'`)
  await new Promise((r) => setTimeout(r, 120))
  const m = await grab()
  await ev(`window.__cands[${i}].style.visibility = ''; delete window.__cands[${i}].dataset.__hid`)
  results.push({ i, label, delta: Number((m - base).toFixed(2)) })
}
results.sort((a, b) => b.delta - a.delta)
for (const r of results.slice(0, 8)) console.log(String(r.delta).padStart(7), r.label)
fs.writeFileSync('_probe/blob-bisect.json', JSON.stringify(results, null, 2))
ws.close()
