/* 基线比对：把两份截图逐状态比 MAE（0 表示像素级完全一致）。用法：node */
import fs from 'node:fs'
import zlib from 'node:zlib'

function readPng(file) {
  // 只解 8bit RGB/RGBA 非隔行的 PNG —— Page.captureScreenshot 就是这个格式
  const buf = fs.readFileSync(file)
  let p = 8
  let w = 0,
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
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error('unsupported png ' + file)
  const channels = colorType === 6 ? 4 : 3
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = w * channels
  const out = Buffer.alloc(h * stride)
  let prev = Buffer.alloc(stride)
  let off = 0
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
        const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
        cur[x] = (cur[x] + pred) & 255
      }
    }
    cur.copy(out, y * stride)
    prev = cur
  }
  return { w, h, channels, data: out }
}

function mae(a, b) {
  const n = Math.min(a.w * a.h, b.w * b.h)
  let sum = 0,
    count = 0
  for (let i = 0; i < n; i++) {
    const ia = i * a.channels,
      ib = i * b.channels
    for (let k = 0; k < 3; k++) {
      sum += Math.abs(a.data[ia + k] - b.data[ib + k])
      count++
    }
  }
  return sum / count
}

const dirs = process.argv.slice(2)
const list = JSON.parse(fs.readFileSync(dirs[0] + '/baseline.json', 'utf8')).shots
const rows = []
for (const s of list) {
  const other = dirs[1] + '/' + s.name + '.png'
  if (!fs.existsSync(other)) {
    rows.push({ state: s.name, mae: 'missing' })
    continue
  }
  const m = mae(readPng(dirs[0] + '/' + s.name + '.png'), readPng(other))
  rows.push({ state: s.name, mae: Number(m.toFixed(3)) })
}
console.table(rows)
const worst = Math.max(...rows.filter((r) => typeof r.mae === 'number').map((r) => r.mae))
console.log('worst MAE =', worst, worst === 0 ? '(像素级一致)' : '')
