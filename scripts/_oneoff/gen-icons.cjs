// 生成托盘 / 任务栏缩略图按钮所需的小尺寸 PNG 图标（无第三方依赖）。
// 断网或换机器后可重复运行：node scripts/gen-icons.cjs
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const OUT = path.join(__dirname, '..', 'electron', 'assets')
fs.mkdirSync(OUT, { recursive: true })

const crcTable = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    t[n] = c
  }
  return t
})()
function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0)
  const t = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
  return Buffer.concat([len, t, data, crc])
}
// pixels: function(x,y) -> [r,g,b,a]
function png(size, pixels) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  const raw = Buffer.alloc(size * (size * 4 + 1))
  let o = 0
  for (let y = 0; y < size; y++) {
    raw[o++] = 0
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixels(x, y)
      raw[o++] = r; raw[o++] = g; raw[o++] = b; raw[o++] = a
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
function pointInPoly(x, y, pts) {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j]
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside
  }
  return inside
}
function starPts(cx, cy, R, r) {
  const pts = []
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5
    const rad = i % 2 === 0 ? R : r
    pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)])
  }
  return pts
}

// 托盘：圆角深底 + 金色五角星，32x32
{
  const size = 32
  const pts = starPts(16, 16, 12, 5.2)
  const buf = png(size, (x, y) => {
    const cx = x + 0.5 - 16, cy = y + 0.5 - 16
    // 圆角方块背景
    const inRounded = (Math.abs(cx) <= 15 && Math.abs(cy) <= 15) &&
      (Math.abs(cx) <= 11 || Math.abs(cy) <= 11 || (Math.abs(cx) - 11) ** 2 + (Math.abs(cy) - 11) ** 2 <= 16)
    if (!inRounded) return [0, 0, 0, 0]
    if (pointInPoly(x + 0.5, y + 0.5, pts)) return [255, 214, 92, 255]
    return [26, 26, 30, 255]
  })
  fs.writeFileSync(path.join(OUT, 'tray.png'), buf)
}

// 缩略图按钮 16x16：白色play / pause / prev / next，透明底
function thumb(kind) {
  const size = 16
  return png(size, (x, y) => {
    const px = x + 0.5, py = y + 0.5
    let on = false
    if (kind === 'play') on = pointInPoly(px, py, [[5, 3], [5, 13], [13, 8]])
    else if (kind === 'pause') on = (px >= 4 && px <= 6.5 && py >= 3 && py <= 13) || (px >= 9.5 && px <= 12 && py >= 3 && py <= 13)
    else if (kind === 'next') on = pointInPoly(px, py, [[6, 3], [6, 13], [13, 8]]) || (px >= 3 && px <= 4.5 && py >= 3 && py <= 13)
    else if (kind === 'prev') on = pointInPoly(px, py, [[10, 3], [10, 13], [3, 8]]) || (px >= 11.5 && px <= 13 && py >= 3 && py <= 13)
    return on ? [255, 255, 255, 255] : [0, 0, 0, 0]
  })
}
for (const k of ['play', 'pause', 'prev', 'next']) fs.writeFileSync(path.join(OUT, k + '.png'), thumb(k))

console.log('图标已生成:', fs.readdirSync(OUT).join(', '))
