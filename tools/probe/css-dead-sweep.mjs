/*
 * 死声明清扫：把「被同一选择器的后置规则、按属性名覆盖」的声明从样式表里删掉。级联规则决定了这些声明永远不可能生效（同选择器 = 同特异性，后写必胜），所以删除是**渲染零变化**的操作；仍要用
 * style-fingerprint 前后比对来证明。用法：node tools/probe/css-dead-sweep.mjs # 只算，不改文件（dry run）
 * node tools/probe/css-dead-sweep.mjs --write # 真删
 * 刻意不碰的情况：- @media / @supports 里的规则（遮蔽关系带条件，交给人工）
 * - 简写与长写互相覆盖（background 对 background-color 之类），按属性名严格比对，宁可漏判
 * - 先写带 !important、后写不带的（后者赢不了）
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
/* --only-full：只删「整条规则全死」的，不碰"部分死"的规则。分两批做，出事能定位到哪一批 */
const ONLY_FULL = process.argv.includes('--only-full')

/* 把注释替换成等长空格，这样后面所有偏移量都和原文对得上 */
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

/* 解析一份样式表：返回每条顶层规则（@media 里的单独打标，供跳过） */
function parseSheet(raw) {
  const code = maskComments(raw)
  const rules = []
  let i = 0
  while (i < code.length) {
    const brace = code.indexOf('{', i)
    if (brace < 0) break
    const headStart = i
    const head = code.slice(headStart, brace)
    const sel = head.trim()
    if (sel.startsWith('@')) {
      // 整块 @ 规则：找配对右括号，块内不再递归（一律跳过）
      let depth = 0
      let j = brace
      for (; j < code.length; j++) {
        if (code[j] === '{') depth++
        else if (code[j] === '}') {
          depth--
          if (depth === 0) break
        }
      }
      rules.push({ at: true, start: headStart, end: j + 1, sel })
      i = j + 1
      continue
    }
    const end = code.indexOf('}', brace)
    if (end < 0) break
    const bodyStart = brace + 1
    const body = code.slice(bodyStart, end)
    // 按顶层分号切声明（忽略括号里的分号，例如 data URI）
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
        if (c > 0) {
          decls.push({
            prop: chunk.slice(0, c).trim(),
            value: chunk.slice(c + 1).trim(),
            from: bodyStart + start,
            to: bodyStart + k + 1, // 含分号
          })
        }
        start = k + 1
      }
    }
    rules.push({
      at: false,
      start: headStart,
      end: end + 1,
      sel: sel.replace(/\s+/g, ' '),
      decls,
      bodyStart,
      bodyEnd: end,
    })
    i = end + 1
  }
  return rules
}

/* 顶层逗号切分选择器（:is(a,b) / [x=a,b] 里的逗号不算） */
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

// 1. 收集：按「文件顺序 + 规则顺序」建成全局级联序列
const seq = []
for (const f of FILES) {
  if (!fs.existsSync(f)) continue
  const raw = fs.readFileSync(f, 'utf8')
  for (const r of parseSheet(raw)) {
    if (r.at) continue
    for (const sel of splitSel(r.sel)) seq.push({ file: f, sel, rule: r, raw })
  }
}

const bySel = new Map()
for (const e of seq) {
  if (!bySel.has(e.sel)) bySel.set(e.sel, [])
  bySel.get(e.sel).push(e)
}
let touched = 0

// 2. 判定：某条声明被它之后的同选择器规则按属性名覆盖（且重要性不弱于自己）
// 注意组规则 `A, B { prop: x }`：删一条声明会同时影响 A 和 B，所以只有当「rule 里每个选择器都各自被更晚的同选择器规则覆盖」时才动手 —— 少删，不乱删。
const ruleDead = new Map() // `${file}#${ruleStart}` -> { file, rule, perSel: Map(sel -> Set(prop)) }
for (const [sel, entries] of bySel) {
  if (entries.length < 2) continue
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    const later = entries.slice(i + 1)
    const decls = e.rule.decls
    if (!decls) continue
    const dead = decls.filter((d) =>
      later.some((l) => l.rule.decls?.some((x) => x.prop === d.prop && beats(d.value, x.value))),
    )
    if (!dead.length) continue
    const key = `${e.file}#${e.rule.start}`
    if (!ruleDead.has(key)) ruleDead.set(key, { file: e.file, rule: e.rule, perSel: new Map() })
    ruleDead.get(key).perSel.set(sel, new Set(dead.map((d) => d.prop)))
    touched++
  }
}
/* 取组内交集：只有所有选择器都判死的属性才算真死 */
const deadDecl = new Map()
let deadRules = 0
let skippedGroupPartial = 0
for (const [key, info] of ruleDead) {
  const sels = splitSel(info.rule.sel)
  const decls = info.rule.decls
  const props = new Set(
    decls.filter((d) => sels.every((s) => info.perSel.get(s)?.has(d.prop))).map((d) => d.prop),
  )
  if (!props.size) {
    skippedGroupPartial++
    continue
  }
  if (props.size < decls.length) skippedGroupPartial++
  deadDecl.set(key, props)
  if (props.size === decls.length) deadRules++
}

console.log('参与判定的重复选择器组 =', [...bySel.values()].filter((v) => v.length > 1).length)
console.log(
  '涉及规则 =',
  touched,
  ' 其中整条规则全死 =',
  deadRules,
  ' 组内只部分选择器被覆盖（跳过部分声明）=',
  skippedGroupPartial,
)

// 3. 汇总每个文件要删的区间：整条死规则删整段；部分死只删那几条声明
const perFile = new Map()
let totalDecls = 0
for (const [key, props] of deadDecl) {
  const rule = ruleDead.get(key).rule
  const file = key.split('#')[0]
  if (!perFile.has(file)) perFile.set(file, { rules: [], decls: [] })
  const bucket = perFile.get(file)
  if (props.size === rule.decls.length) {
    bucket.rules.push([rule.start, rule.end])
    continue
  }
  if (ONLY_FULL) continue
  for (const d of rule.decls)
    if (props.has(d.prop)) {
      bucket.decls.push([d.from, d.to])
      totalDecls++
    }
}
for (const r of perFile.values()) totalDecls += r.rules.length
console.log(
  '整条删除规则 =',
  [...perFile.values()].reduce((a, b) => a + b.rules.length, 0),
  ' 单删声明 =',
  totalDecls - [...perFile.values()].reduce((a, b) => a + b.rules.length, 0),
)
if (!WRITE) {
  console.log('\n(dry run，未改文件。加 --write 真删)')
  process.exit(0)
}

for (const [f, bucket] of perFile) {
  const raw = fs.readFileSync(f, 'utf8')
  const ranges = [...bucket.rules, ...bucket.decls].sort((a, b) => b[0] - a[0]) // 从后往前，偏移不失效
  let out = raw
  for (const [a, b] of ranges) out = out.slice(0, a) + out.slice(b)
  fs.writeFileSync(f, out)
  console.log('written', f, '删规则', bucket.rules.length, '删声明', bucket.decls.length)
}
