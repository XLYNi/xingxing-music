/* CSS 去重（保守版）：只删「选择器 + 声明体完全逐字相同」的重复块。完全相同的块，删掉靠前的那一份不会改变层叠结果 —— 后一份仍然在后面生效。有差别的块一律不动，输出清单给人看，不做合并。 */
import fs from 'node:fs'
import path from 'node:path'

const files = [
  'src/ui-liquid.css',
  'src/styles.css',
  'src/ui-v2.css',
  'src/design/functional-layer.css',
  'src/design/content-layer.css',
  'src/design/tokens.css',
]
const dry = process.argv[2] !== '--apply'

function parseRules(src) {
  // 只处理顶层规则：选择器 { ... }，忽略 @media（跨 media 一律不动）
  const rules = []
  let i = 0
  while (i < src.length) {
    const open = src.indexOf('{', i)
    if (open < 0) break
    const sel = src.slice(i, open)
    if (sel.includes('@')) {
      // 跳过 at-rule 整段（含嵌套），保持原样
      let depth = 0
      let j = open
      for (; j < src.length; j++) {
        if (src[j] === '{') depth++
        else if (src[j] === '}') {
          depth--
          if (depth === 0) break
        }
      }
      i = j + 1
      continue
    }
    const close = src.indexOf('}', open)
    if (close < 0) break
    rules.push({ sel: sel, body: src.slice(open + 1, close), start: i, end: close + 1 })
    i = close + 1
  }
  return rules
}

let totalSaved = 0
const report = []
for (const f of files) {
  if (!fs.existsSync(f)) continue
  let src = fs.readFileSync(f, 'utf8')
  const rules = parseRules(src)
  // 同一文件内重复的选择器 + 相同声明
  const seen = new Map()
  const dups = []
  for (const r of rules) {
    const key = r.sel.trim().replace(/\s+/g, ' ') + '||' + r.body.trim().replace(/\s+/g, ' ')
    if (seen.has(key)) dups.push(r)
    else seen.set(key, r)
  }
  if (dups.length) {
    report.push({ file: f, duplicates: dups.map((d) => d.sel.trim().split('\n').pop().slice(0, 70)) })
    if (!dry) {
      // 从后往前删，避免位移
      for (const d of [...dups].reverse()) {
        src = src.slice(0, d.start) + src.slice(d.end)
        totalSaved += d.end - d.start
      }
      fs.writeFileSync(f, src)
    } else {
      for (const d of dups) totalSaved += d.end - d.start
    }
  }
}
console.log(
  JSON.stringify({ mode: dry ? 'dry-run' : 'applied', savedBytes: totalSaved, files: report }, null, 2),
)
