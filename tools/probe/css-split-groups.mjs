/*
 * 把「一组选择器共享一份声明」的规则拆成「每个选择器一条独立规则」。为什么：css-dead-sweep 按属性名判死时，若组里只有部分选择器被更晚的同选择器规则覆盖，删那条声明会伤到没被覆盖的几个。
 * 拆开后每个选择器各自独立，死声明能各自删干净。安全性：拆分不改变任何选择器的相对级联顺序（几条规则落在同一个位置，顺序不变），所以是渲染零变化的重构；仍用像素基线前后比对来证明。用法：node
 * tools/probe/css-split-groups.mjs [--write]
 * 默认只拆「组内覆盖情况不一致」的规则，纯组内一致的规则留给 css-dead-sweep 自己判。
 */
import fs from 'node:fs'

const FILES = [
  'src/styles.css',
  'src/ui-v2.css',
  'src/ui-liquid.css',
  'src/design/tokens.css',
  'src/design/content-layer.css',
  'src/design/functional-layer.css',
]

const WRITE = process.argv.includes('--write')
const ALL = process.argv.includes('--all') // 拆掉所有组规则（不只看覆盖不一致的），为跨文件去重铺路

function maskComments(text) {
  const out = text.split('')
  let i = 0
  while (i < out.length) {
    if (out[i] === '/' && out[i + 1] === '*') {
      let j = i
      while (j < out.length && !(out[j] === '*' && out[j + 1] === '/')) j++
      for (let k = i; k < Math.min(j + 2, out.length); k++) if (out[k] !== '\n') out[k] = ' '
      i = j + 2
    } else i++
  }
  return out.join('')
}

function parseSheet(raw) {
  const code = maskComments(raw)
  const rules = []
  let i = 0
  while (i < code.length) {
    const brace = code.indexOf('{', i)
    if (brace < 0) break
    const head = code.slice(i, brace)
    const sel = head.trim()
    if (sel.startsWith('@')) {
      let depth = 0
      let j = brace
      for (; j < code.length; j++) {
        if (code[j] === '{') depth++
        else if (code[j] === '}') {
          depth--
          if (depth === 0) break
        }
      }
      rules.push({ at: true, start: i, end: j + 1 })
      i = j + 1
      continue
    }
    const end = code.indexOf('}', brace)
    if (end < 0) break
    const body = code.slice(brace + 1, end)
    const decls = []
    let depth = 0
    let start = 0
    for (let k = 0; k < body.length; k++) {
      const ch = body[k]
      if (ch === '(' || ch === '[') depth++
      else if (ch === ')' || ch === ']') depth--
      else if (ch === ';' && depth === 0) {
        const chunk = body.slice(start, k)
        const c = chunk.indexOf(':')
        if (c > 0) decls.push({ prop: chunk.slice(0, c).trim(), value: chunk.slice(c + 1).trim() })
        start = k + 1
      }
    }
    rules.push({ at: false, start: i, end: end + 1, head, body, decls, brace, close: end })
    i = end + 1
  }
  return rules
}

function splitSel(head) {
  const out = []
  let depth = 0
  let cur = ''
  for (const ch of head) {
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out.filter(Boolean)
}

const beats = (early, late) => {
  const e = /!important/.test(early)
  const l = /!important/.test(late)
  return e === l ? true : l
}

const sheets = []
for (const f of FILES) {
  if (!fs.existsSync(f)) continue
  const raw = fs.readFileSync(f, 'utf8')
  const rules = parseSheet(raw)
  sheets.push({ file: f, raw, rules })
}

/* 全局级联序列，用来算「这条规则对某个选择器有几个属性被更晚的同选择器规则覆盖」 */
const seq = []
for (const sh of sheets)
  for (const r of sh.rules) {
    if (r.at) continue
    for (const sel of splitSel(r.head)) seq.push({ file: sh.file, sel, rule: r })
  }
const bySel = new Map()
for (const e of seq) {
  if (!bySel.has(e.sel)) bySel.set(e.sel, [])
  bySel.get(e.sel).push(e)
}
const coversCount = (sel, rule) => {
  const es = bySel.get(sel) || []
  const idx = es.findIndex((z) => z.rule === rule)
  if (idx < 0) return 0
  const later = es.slice(idx + 1)
  return rule.decls.filter((d) =>
    later.some((l) => l.rule.decls.some((x) => x.prop === d.prop && beats(d.value, x.value))),
  ).length
}

let planCount = 0
for (const sh of sheets) {
  const ranges = []
  for (const r of sh.rules) {
    if (r.at) continue
    const sels = splitSel(r.head)
    if (sels.length < 2) continue
    const counts = sels.map((s) => coversCount(s, r))
    const some = counts.some((c) => c > 0)
    const all = counts.every((c) => c === r.decls.length)
    if (!ALL && (!some || all)) continue // 全没覆盖 / 全被覆盖：交给 sweep 处理
    const indent = sh.raw.slice(0, r.start).split('\n').pop().match(/^\s*/)[0]
    const parts = sels.map((s) => `${indent}${s} {${r.body}}`)
    ranges.push({ from: r.start, to: r.end, text: parts.join('\n\n') + '\n' })
    planCount++
  }
  if (!ranges.length) continue
  console.log('split', sh.file, ranges.length)
  if (!WRITE) continue
  const out = sh.raw.split('')
  const text = sh.raw
  let result = text
  for (const rg of ranges.sort((a, b) => b.from - a.from)) {
    result = result.slice(0, rg.from) + rg.text + result.slice(rg.to)
  }
  fs.writeFileSync(sh.file, result)
  out.length = 0
}

console.log(
  WRITE ? `\n拆分完成，共 ${planCount} 条组规则` : `\n(dry run) 待拆分组规则 = ${planCount}，加 --write 真改`,
)
