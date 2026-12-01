/*
 * 两向对账：A) CSS 里 var(--x) 用到但全项目没有定义的变量（会静默失效）
 * B) 代码里 className 写了、CSS 里没有对应规则的选择器（会静默没样式）
 * 只做静态判定，动态拼接的部分单独列出待人工确认。
 */
import fs from 'node:fs'
import path from 'node:path'

const CSS = [
  'src/styles.css',
  'src/ui-v2.css',
  'src/ui-liquid.css',
  'src/design/tokens.css',
  'src/design/content-layer.css',
  'src/design/functional-layer.css',
]
const css = CSS.map((f) => fs.readFileSync(f, 'utf8')).join('\n')

/* ---------- A ---------- */
const defined = new Set([...css.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]))
const codeFiles = []
const walk = (p) => {
  if (!fs.existsSync(p)) return
  const st = fs.statSync(p)
  if (st.isFile()) {
    if (/\.(jsx?|mjs|ts)$/.test(p)) codeFiles.push(p)
    return
  }
  for (const e of fs.readdirSync(p)) {
    if (e === 'node_modules' || e === '_probe') continue
    walk(path.join(p, e))
  }
}
;['src', 'electron'].forEach(walk)
const codeText = codeFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')
/* JS 也可能 setProperty 定义变量 */
for (const m of codeText.matchAll(/setProperty\(\s*['"`](--[a-zA-Z0-9_-]+)/g)) defined.add(m[1])
for (const m of codeText.matchAll(/['"`](--[a-zA-Z0-9_-]+)['"`]\s*:/g)) defined.add(m[1])

const used = new Set([...css.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)].map((m) => m[1]))
for (const m of codeText.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) used.add(m[1])

const undefVars = [...used].filter((v) => !defined.has(v))

/* ---------- B ---------- */
const cssClasses = new Set(
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((m) => m[1]),
)
const codeClasses = new Set()
for (const f of codeFiles) {
  const t = fs.readFileSync(f, 'utf8')
  for (const m of t.matchAll(/className\s*=\s*{?\s*[`'"]([^`'"]+)[`'"]/g)) {
    for (const tok of m[1].split(/\s+/)) {
      if (tok.includes('${') || tok.includes('{')) continue
      if (/^[a-zA-Z][\w-]*$/.test(tok)) codeClasses.add(tok)
    }
  }
}
const orphanClasses = [...codeClasses].filter((c) => !cssClasses.has(c)).sort()

console.log('=== A：CSS/JS 里用了但没定义的 CSS 变量 ===')
console.log(undefVars.length ? undefVars.join(' ') : '（无）')
console.log('')
console.log('=== B：代码 className 里写了、CSS 里没有规则类 ===')
console.log(`共 ${orphanClasses.length} 个`)
console.log(orphanClasses.join(' '))
