/*
 * computed-style 指纹：给 CSS 迁域提供「逐元素、逐属性」的裁决依据。
 *
 * 像素基线只能告诉我们「变了」，不能告诉我们「哪条规则翻了」；而且 CSS 层序
 * 优先于特异性，静态选择器比对也无法判断某条声明是不是当前赢家。这里在真实
 * Electron 页面里读取每个元素的 getComputedStyle，把结果按 DOM 顺序存成 JSON。
 * 迁移前后各跑一次，用 compare-computed-style.mjs 逐项对比，差异必须逐条解释。
 *
 * 用法：XINGXING_VISUAL_OUT=_probe/styles-before npm run test:visual -- --styles
 *      XINGXING_VISUAL_OUT=_probe/styles-after  npm run test:visual -- --styles
 */
import fs from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'
import { fingerprintPng } from './visualFingerprint.mjs'

const root = path.join(import.meta.dirname, '..', '..')
const outDir = process.argv[2] || path.join('_probe', 'styles')
fs.mkdirSync(outDir, { recursive: true })

/* 只抓 CSS 里真正出现过的属性 + 常用布局属性，避免把几百个默认值全塞进 JSON。 */
const EXTRA = [
  'display',
  'position',
  'visibility',
  'opacity',
  'z-index',
  'width',
  'height',
  'min-width',
  'max-width',
  'min-height',
  'max-height',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'gap',
  'row-gap',
  'column-gap',
  'flex',
  'flex-grow',
  'flex-shrink',
  'flex-basis',
  'flex-direction',
  'align-items',
  'justify-content',
  'grid-template-columns',
  'color',
  'background',
  'background-color',
  'background-image',
  'border',
  'border-color',
  'border-radius',
  'box-shadow',
  'outline',
  'transform',
  'font-size',
  'font-weight',
  'line-height',
  'text-align',
  'overflow',
  'text-overflow',
  'white-space',
  'animation',
  'transition',
  'cursor',
  'inset',
  'top',
  'right',
  'bottom',
  'left',
  'pointer-events',
  'filter',
  'backdrop-filter',
  'mix-blend-mode',
  'isolation',
  'object-fit',
  'stroke',
  'fill',
]

/** @param {string} dir */
function collectProps(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') collectProps(full, out)
      continue
    }
    if (!entry.name.endsWith('.css')) continue
    const css = fs.readFileSync(full, 'utf8')
    postcss.parse(css).walkDecls((decl) => out.add(decl.prop))
  }
  return out
}

const props = [...collectProps(path.join(root, 'src'), new Set(EXTRA))].sort()

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((t) => t.type === 'page' && String(t.url).includes('5173'))
if (!page) throw new Error('[computed-style] 找不到 5173 主窗口 CDP target')

const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
/** @type {Map<number, (m: any) => void>} */
const pending = new Map()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  }
})
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
/** @param {string} method @param {Record<string, unknown>} params */
const send = (method, params) =>
  new Promise((r) => {
    const id = ++seq
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method, params }))
  })

/** @param {string} expression */
const ev = async (expression) => {
  const id = ++seq
  const response = await new Promise((r) => {
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }))
  })
  const exc = response.result?.exceptionDetails
  if (exc) throw new Error(`[computed-style] 页面求值失败：${exc.exception?.description || exc.text}`)
  return response.result?.result?.value
}

/** 首屏 effect 与 CDP 页面注册需要时间；只抓到几个元素时结论没有意义。 */
let mounted = false
for (let i = 0; i < 100; i++) {
  mounted = await ev(
    `!!(document.querySelector('.side-nav') && document.querySelector('.playerbar') && ` +
      `document.querySelectorAll('body *').length > 50)`,
  )
  if (mounted) break
  await new Promise((r) => setTimeout(r, 200))
}
if (!mounted) throw new Error('[computed-style] 20s 内没有等到应用外壳挂载')

/* 先留一张未冻结动画的截图指纹：计算样式看不到伪元素/动画帧，像素能看到。 */
await send('Page.enable', {})
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
const data = shot.result?.data
if (!data) throw new Error('[computed-style] CDP 截图没有返回数据')
const screenPng = Buffer.from(data, 'base64')
fs.writeFileSync(path.join(outDir, 'screen.png'), screenPng)

/* 主题切换会触发过渡/动画；不关掉就会抓到中间帧（如 rgba(...,254) → 255）。 */
await ev(`(() => {
  const style = document.createElement('style');
  style.id = 'computed-style-freeze';
  style.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }';
  document.head.appendChild(style);
  return true;
})()`)

/** @param {string} theme */
async function capture(theme) {
  await ev(
    `document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)}); ` +
      `document.documentElement.getAttribute('data-theme')`,
  )
  /* 等一帧让样式重算；不依赖动画完成，只读 computed style。 */
  await new Promise((r) => setTimeout(r, 120))
  return ev(`(() => {
    const props = ${JSON.stringify(props)};
    return [...document.querySelectorAll('body *')].map((el, i) => {
      const cs = getComputedStyle(el);
      const row = { i, tag: el.tagName, cls: String(el.className || '').slice(0, 100) };
      for (const p of props) row[p] = cs.getPropertyValue(p);
      return row;
    });
  })()`)
}

const result = {
  at: new Date().toISOString(),
  screenFp: fingerprintPng(screenPng).fp,
  props,
  themes: { light: await capture('light'), dark: await capture('dark') },
}
fs.writeFileSync(path.join(outDir, 'styles.json'), JSON.stringify(result))
console.log(
  `[computed-style] saved ${path.join(outDir, 'styles.json')}：` +
    `${result.themes.light.length} 个元素 × ${props.length} 属性 × 2 主题`,
)
ws.close()
