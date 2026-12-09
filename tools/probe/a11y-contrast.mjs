/*
 * 玻璃表面文字「成品可读性」核算。
 *
 * axe 的 color-contrast 遇到半透明玻璃叠壁纸只能报 incomplete——它不知道背后是什么颜色。
 * 靠人眼逐态核对也不现实。这里的做法是直接量这一帧的真实像素：
 *
 *   1. 记下所有「自己带可见文字」的元素的框、前景色、字号；
 *   2. 注入一条只把文字变透明的样式，再抓一张图——
 *      布局与玻璃、渐变、壁纸全部不动，只是字形消失，框内剩下的就是这块文字的真实底色；
 *   3. 在每个框内取 10% / 90% 两端亮度算 WCAG 比值，取更差的那个；
 *   4. 分三档判：
 *      · 功能层（侧栏、标题栏、播放条、浮层、菜单）低于 3.0 —— 真读不清，阻断；
 *      · 低于 AA（4.5 / 大字 3.0）—— 记入警告台账，不阻断；
 *      · 内容层文字低于 3.0 —— 只记台账，不阻断。
 *
 * 为什么内容层不阻断：`.content` 是 transparent，文字直接压在壁纸上，亮度完全由
 * 壁纸决定；要让内容层稳定达到任何阈值，唯一的路是给它加 material 底色，那是视觉
 * 改版，不能在质量门里顺手做。功能层有自己的玻璃底，达不达标是代码问题，必须守。
 * 这份台账每态都会打印前几条，回归了能看见；等哪天真给内容层加底，把
 * 内容层也并入 blocking 即可。
 *
 * 装饰性文字（祖先 aria-hidden）按 WCAG「incidental」不参与判定。
 */
import { PNG } from 'pngjs'

/** 硬下限：低于此值视为文字不可读，阻断。 */
export const FLOOR = 3
/** WCAG AA：正常字号 4.5、大字 3.0。仅作警告。 */

/** @param {number} r @param {number} g @param {number} b */
function relLum(r, g, b) {
  const f = (v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

/** @param {number} a @param {number} b */
function ratioOf(a, b) {
  const hi = Math.max(a, b)
  const lo = Math.min(a, b)
  return (hi + 0.05) / (lo + 0.05)
}

const HIDE_TEXT_CSS = `* {
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
  text-shadow: none !important;
  text-decoration-color: transparent !important;
  caret-color: transparent !important;
}`

/**
 * 抓一帧，按真实像素判每段文字的对比度。
 * @param {{ send: (m: string, p?: Record<string, unknown>) => Promise<any>, ev: (e: string) => Promise<any> }} client
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<{ fails: Array<any>, warns: Array<any> }>}
 */
export async function auditWorstCaseContrast(client, opts = {}) {
  const limit = opts.limit || 40
  const nodes = /** @type {any[]} */ (
    await client.ev(`(() => {
      const parse = (c) => {
        const m = /rgba?\\(([^)]+)\\)/.exec(c || '')
        if (!m) return null
        const p = m[1].split(',').map((v) => parseFloat(v))
        return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }
      }
      const pathOf = (el) => {
        const parts = []
        let p = el
        while (p && p !== document.body && parts.length < 4) {
          let s = p.tagName.toLowerCase()
          if (p.id) s += '#' + p.id
          else if (p.className && typeof p.className === 'string')
            s += '.' + p.className.trim().split(/\\s+/).slice(0, 2).join('.')
          parts.unshift(s)
          p = p.parentElement
        }
        return parts.join(' > ')
      }
      const out = []
      for (const el of document.querySelectorAll('body *')) {
        if (['SCRIPT', 'STYLE', 'TEMPLATE', 'SVG'].includes(el.tagName)) continue
        const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.nodeValue.trim())
        if (!own.length) continue
        // 装饰性文字不承担信息，不参与对比度判定。
        if (el.closest('[aria-hidden="true"]')) continue
        let hidden = false
        let p = el
        while (p) {
          const s = getComputedStyle(p)
          if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) { hidden = true; break }
          p = p.parentElement
        }
        if (hidden) continue
        const r = el.getBoundingClientRect()
        if (r.width < 1 || r.height < 1) continue
        if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue
        const cs = getComputedStyle(el)
        const fg = parse(cs.color)
        if (!fg) continue
        // 渐变裁字（background-clip: text）的元素，藏字也藏不掉它的渐变字面，跳过。
        if (/text/.test(cs.webkitBackgroundClip || '')) continue
        // 分层：功能层（侧栏、标题栏、播放条、浮层、菜单）有明确的玻璃底，
        // 对比度必须达标；内容层现在是 transparent（文字直接压壁纸或专辑图），
        // 亮度由壁纸/封面决定，只记台账不阻断。舞台页整页叠在专辑图上，算内容。
        const functional = !!el.closest(
          '.side-nav, .titlebar, .playerbar, .modal-mask, .ctx-mask, .ctx-menu, .ps-popover, .gs-suggest',
        )
        // 浮层打开时整页会被压暗，此时背景里的文字不是「正在被读的表面」，
        // 量到的低对比度是压暗造成的，跳过。
        const mask = document.querySelector('.modal-mask, .ctx-mask')
        if (mask && !mask.contains(el) && !el.closest('.ctx-menu, .ps-popover')) continue
        const size = parseFloat(cs.fontSize) || 16
        const weight = Number(cs.fontWeight) || 400
        out.push({
          selector: pathOf(el),
          text: own.map((n) => n.nodeValue.trim()).join(' ').slice(0, 24),
          rect: [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10),
          fg,
          functional,
          // 大字按 WCAG 的定义放宽到 3.0。
          aa: size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5,
        })
      }
      return { nodes: out, view: [innerWidth, innerHeight] }
    })()`)
  )

  // 藏字抓图：这一帧里每个框内部只剩它自己的底（玻璃、渐变、壁纸的合成结果）。
  const styleId = '__a11y_hide_text__'
  await client.ev(`(() => {
    let s = document.getElementById(${JSON.stringify(styleId)})
    if (!s) { s = document.createElement('style'); s.id = ${JSON.stringify(styleId)}; document.head.appendChild(s) }
    s.textContent = ${JSON.stringify(HIDE_TEXT_CSS)}
    return true
  })()`)
  let png
  try {
    await new Promise((r) => setTimeout(r, 160))
    const shot = await client.send('Page.captureScreenshot', { format: 'png' })
    png = PNG.sync.read(Buffer.from(shot.result.data, 'base64'))
  } finally {
    await client.ev(
      `(() => { document.getElementById(${JSON.stringify(styleId)})?.remove(); return true })()`,
    )
  }

  const scaleX = png.width / nodes.view[0]
  const scaleY = png.height / nodes.view[1]
  const fails = []
  const warns = []

  for (const n of nodes.nodes) {
    const x0 = Math.max(0, Math.floor(n.rect[0] * scaleX))
    const y0 = Math.max(0, Math.floor(n.rect[1] * scaleY))
    const x1 = Math.min(png.width - 1, Math.ceil((n.rect[0] + n.rect[2]) * scaleX))
    const y1 = Math.min(png.height - 1, Math.ceil((n.rect[1] + n.rect[3]) * scaleY))
    const lums = []
    let sr = 0
    let sg = 0
    let sb = 0
    let count = 0
    // 内缩 1px 避开边框与圆角的抗锯齿。
    for (let y = y0 + 1; y < y1; y++) {
      for (let x = x0 + 1; x < x1; x++) {
        const i = (y * png.width + x) * 4
        const r = png.data[i]
        const g = png.data[i + 1]
        const b = png.data[i + 2]
        lums.push(relLum(r, g, b))
        sr += r
        sg += g
        sb += b
        count++
      }
    }
    if (count < 8) continue
    lums.sort((a, b) => a - b)
    // 取 10/90 分位而不是极值：壁纸里的星点、反光只有零星像素，
    // 用极值会被几个亮点/暗点带偏，分位更接近文字实际压着的那片底色。
    const lo = lums[Math.floor(lums.length * 0.1)]
    const hi = lums[Math.floor(lums.length * 0.9)]
    const midR = sr / count
    const midG = sg / count
    const midB = sb / count
    const fg =
      n.fg.a < 1
        ? {
            r: n.fg.r * n.fg.a + midR * (1 - n.fg.a),
            g: n.fg.g * n.fg.a + midG * (1 - n.fg.a),
            b: n.fg.b * n.fg.a + midB * (1 - n.fg.a),
          }
        : n.fg
    const textLum = relLum(fg.r, fg.g, fg.b)
    const worst = Math.min(ratioOf(textLum, lo), ratioOf(textLum, hi))
    const item = {
      selector: n.selector,
      text: n.text,
      color: `rgb(${Math.round(fg.r)}, ${Math.round(fg.g)}, ${Math.round(fg.b)})`,
      ratio: Math.round(worst * 100) / 100,
      aa: n.aa,
    }
    if (worst < FLOOR - 1e-6 && n.functional) fails.push(item)
    else if (worst < n.aa - 1e-6) warns.push(item)
  }

  const byWorst = (a, b) => a.ratio - b.ratio
  fails.sort(byWorst)
  warns.sort(byWorst)
  return { fails: fails.slice(0, limit), warns: warns.slice(0, limit) }
}

/**
 * 只用于本地量查：把清单汇总成一行摘要。
 * @param {Array<{ ratio: number, aa: number, selector: string, text: string }>} fails
 */
export function summarizeContrast(fails) {
  if (!fails.length) return '0 条不可读'
  const worst = fails[0]
  return `${fails.length} 条不可读，最差 ${worst.ratio}:1（AA ${worst.aa}）${worst.selector} "${worst.text}"`
}
