/*
 * 把「同一选择器跨文件/跨层被写成多条规则」合并成一条。
 *
 * 背景：styles.css → ui-v2.css → ui-liquid.css 三层叠加，同一选择器常在三处
 * 各写一段不同属性。合并口径（保守）：
 * - 合并后把规则放到**最后一处出现的位置**。级联越晚越强，被合并的声明只会
 *   变强、不会变弱；同属性没有双写时，赢家值不变。
 * - 只有「中途存在一个不同选择器、写了同一属性、特密度相同」才判为有风险：
 *   位置一挪可能翻盘。有风险的组整个跳过，留给人工。
 * - 特密度不同的规则不受位置影响，不当风险。
 *
 * 用法：
 * node tools/probe/css-merge-dup.mjs                 # 只出报告
 * node tools/probe/css-merge-dup.mjs --write         # 只合无风险的组
 * node tools/probe/css-merge-dup.mjs --write --all   # 连有风险的组一起合（需逐元素比对）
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
const ALL = process.argv.includes('--all')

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
    const sel = code.slice(i, brace).trim()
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
        if (c > 0)
          decls.push({ prop: chunk.slice(0, c).trim(), value: chunk.slice(c + 1).trim(), raw: chunk })
        start = k + 1
      }
    }
    rules.push({
      at: false,
      start: i,
      end: end + 1,
      brace,
      close: end,
      sel: sel.replace(/\s+/g, ' '),
      body,
      decls,
    })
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

/* 粗略特密度：id=a / class+attr+pseudo-class=b / element+pseudo-element=c（:is 内取最大，这里简化按整体算） */
function specificity(sel) {
  const s = sel.replace(/:is\(([^)]*)\)/g, (_, inner) => ' ' + inner.split(',').join(' '))
  const ids = (s.match(/#[\w-]+/g) || []).length
  const classes = (s.match(/[.[][\w-]+/g) || []).length + (s.match(/:[a-zA-Z-]+(?!\()/g) || []).length
  const tags = (s.replace(/:[\w-]+(\([^)]*\))?/g, '').match(/^[a-zA-Z]+|\s+[a-zA-Z]+/g) || []).length
  return `${ids}-${classes}-${tags}`
}

/*
 * 简写/长写同族归并：padding 与 padding-bottom 不是同一个属性名，但抢同一个结果。一个组里若同时出现同族的两条声明，合并（=把早的那条挪到后面）会让长写反超简写，计算值就变了 ——
 * 这种组不合并，留给人工。
 */
const FAMILIES = [
  'padding',
  'margin',
  'border',
  'background',
  'font',
  'flex',
  'grid',
  'gap',
  'overflow',
  'inset',
  'transition',
  'animation',
  'mask',
  'outline',
  'text-decoration',
  'place',
  'align',
  'justify',
  'list-style',
  'object',
  'scroll',
  'column',
  'row',
]
function familyOf(prop) {
  if (['top', 'right', 'bottom', 'left'].includes(prop)) return 'inset'
  for (const f of FAMILIES) if (prop === f || prop.startsWith(f + '-')) return f
  return prop
}

function classTokens(sel) {
  const out = new Set()
  for (const m of sel.matchAll(/\.([\w-]+)/g)) out.add(m[1])
  return out
}

const sheets = new Map()
const flat = [] // 全局级联序列：{file, fileIdx, rule, order}
for (const [fi, f] of FILES.entries()) {
  if (!fs.existsSync(f)) continue
  const raw = fs.readFileSync(f, 'utf8')
  const rules = parseSheet(raw)
  sheets.set(f, { raw, rules })
  for (const r of rules) {
    if (r.at) continue
    flat.push({ file: f, fileIdx: fi, rule: r, order: flat.length })
  }
}

/* 按选择器字符串分组（组内可能一条规则带好几个选择器，这里只在"这条规则的整串选择器相同"时才算重复） */
const groups = new Map()
for (const e of flat) {
  const key = e.rule.sel
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(e)
}

/*
 * 主题层守卫：主题 token 是「同一批自定义属性在浅色块、深色块、tokens 块里各写一遍」，位置一动，深浅两套就互相反超（真踩过：--lg-line 深浅从 .16/.42 直接对调）。凡是选择器碰
 * html / :root / [data-theme] / [data-ink]，或者声明里有自定义属性，一律不合并。
 */
const isThemeSel = (sel) => /:root|(^|\s|,)html\b|\[data-theme|\[data-ink|:is\(\[data-theme/.test(sel)
const hasCustomProp = (rule) => rule.decls.some((d) => d.prop.startsWith('--'))

const dup = [...groups.entries()].filter(([, v]) => v.length > 1)
console.log('顶层重复选择器组 =', dup.length)

/* --watch：不合并，只把「所有重复选择器组」的观察名单写出来。做前后对照时前后必须用同一份名单，否则一处名单变了，比对结果里全是 undefined。 */
if (process.argv.includes('--watch')) {
  const plan = {
    selectors: dup.map(([sel]) => sel),
    props: [...new Set(dup.flatMap(([, v]) => v.flatMap((e) => e.rule.decls.map((d) => d.prop))))],
  }
  fs.writeFileSync('_probe/watch-plan.json', JSON.stringify(plan, null, 2))
  console.log(
    '观察名单写到 _probe/watch-plan.json：选择器',
    plan.selectors.length,
    ' 属性',
    plan.props.length,
  )
  process.exit(0)
}

const safe = []
const risky = []
for (const [sel, entries] of dup) {
  // 主题层 / 自定义属性层，一律不碰
  if (isThemeSel(sel) || entries.some((e) => hasCustomProp(e.rule))) {
    risky.push({ sel, why: '主题层（html/:root/[data-theme]/自定义属性），位置一动深浅会反超' })
    continue
  }
  // 同族简写与长写不直接跳过：合并时按原有级联顺序把各处的声明串进同一条规则，
  // 简写与长写的先后关系保持不变，赢家自然不变（`padding-bottom` 先、`padding` 后 →
  // 仍是简写赢）。
  // 需要防止的是「位置一挪，被别的选择器同样的属性反超」，下面按特异性与类名共现检查。

  const target = entries[entries.length - 1]
  const flags = []
  const spec = specificity(sel)
  for (const e of entries) {
    if (e === target) continue
    const tokens = classTokens(sel)
    for (const d of e.rule.decls) {
      // 从老位置之后、到新位置之前，有没有别的选择器写了同一个属性且特密度相同、且可能命中同一元素
      for (let o = e.order + 1; o < target.order; o++) {
        const q = flat[o]
        if (q.rule.sel === sel) continue
        if (specificity(q.rule.sel) !== spec) continue
        const hit = q.rule.decls.find((x) => familyOf(x.prop) === familyOf(d.prop))
        if (!hit) continue
        const qTokens = classTokens(q.rule.sel)
        const share = [...qTokens].some((t) => tokens.has(t))
        if (!share) continue
        flags.push(`${d.prop}: ${q.file} ${q.rule.sel}`)
        break
      }
    }
  }
  if (flags.length) risky.push({ sel, why: flags.slice(0, 3).join(' | ') })
  else safe.push({ sel, entries, target })
}

console.log('可安全合并的组 =', safe.length, '  有风险跳过 =', risky.length)
const byFilePair = {}
for (const g of safe) {
  const from = g.entries.map((e) => e.file.replace(/^src\//, '')).join(' → ')
  byFilePair[from] = (byFilePair[from] || 0) + 1
}
console.log('\n迁移路线（信息来源文件 → 目标文件）：')
for (const [k, v] of Object.entries(byFilePair).sort((a, b) => b[1] - a[1])) console.log('  ', v, '组 ', k)
if (risky.length) {
  console.log('\n有风险（位置一挪可能翻盘）的前 10 组：')
  for (const r of risky.slice(0, 10)) console.log('  ', r.sel, '::', r.why)
}

if (!WRITE) {
  console.log('\n(dry run，未改文件。加 --write 真合并)')
}

/* 给 sel-style-snapshot.mjs 用的观察名单：只盯这些选择器 + 这些属性，快照才不至于几十 MB */
const plan = {
  selectors: safe.map((g) => g.sel),
  props: [...new Set(safe.flatMap((g) => g.entries.flatMap((e) => e.rule.decls.map((d) => d.prop))))],
}
fs.writeFileSync('_probe/merge-plan.json', JSON.stringify(plan, null, 2))
console.log(
  '观察名单已写到 _probe/merge-plan.json（选择器',
  plan.selectors.length,
  '个，属性',
  plan.props.length,
  '个）',
)

if (!WRITE) {
  process.exit(0)
}

const chosen = ALL
  ? [
      ...safe,
      ...dup
        .filter(([sel]) => risky.some((r) => r.sel === sel))
        .map(([sel, entries]) => ({ sel, entries, target: entries[entries.length - 1] })),
    ]
  : safe

/*
 * 生成每个文件的新内容：- 目标规则原地不动（选择器头与上方注释都不动），把它的 body 换成**按级联顺序拼接的多段 body**
 * （先出现的文件在前、后出现的在后）—— 简写/长写、同族声明之间的先后关系因此原样保留；- 其它几处整块删掉，但先算一个"选择器起点"，只删选择器本身、把上面描述性的注释留下来
 * （多行选择器头 / 同一行前面还有别的选择器时退回整块删，此时注释会一起没，脚本会报数量）。
 */
const edits = new Map() // file -> {del: [[from,to]], ins: [[from,to,text]]}
const addEdit = (f, kind, item) => {
  if (!edits.has(f)) edits.set(f, { del: [], ins: [] })
  edits.get(f)[kind].push(item)
}
let merged = 0
let fallbackDeletes = 0
for (const g of chosen) {
  const target = g.target
  const bodyText = g.entries.map((e) => e.rule.body.replace(/\s+$/, '') + '\n').join('')
  addEdit(target.file, 'ins', [target.rule.brace + 1, target.rule.close, bodyText])

  for (const e of g.entries) {
    if (e === target) continue
    const sheet = sheets.get(e.file)
    const code = maskComments(sheet.raw)
    // 选择器起点：从 '{' 往回走到行首，再看这条规则前面（到上一条规则结束）除了空白/注释还有没有别的东西
    let t = e.rule.brace
    while (t > e.rule.start && code[t - 1] !== '\n') t--
    while (t < e.rule.brace && (code[t] === ' ' || code[t] === '\t')) t++
    const prefix = code.slice(e.rule.start, t).replace(/\s+/g, '')
    if (prefix) {
      addEdit(e.file, 'del', [e.rule.start, e.rule.end])
      fallbackDeletes++
    } else addEdit(e.file, 'del', [t, e.rule.end])
  }
  merged++
}

for (const [f, ed] of edits) {
  let raw = sheets.get(f).raw
  const ops = [
    ...ed.del.map(([a, b]) => ({ from: a, to: b, text: '' })),
    ...ed.ins.map(([a, b, t]) => ({ from: a, to: b, text: t })),
  ].sort((x, y) => y.from - x.from)
  for (const op of ops) raw = raw.slice(0, op.from) + op.text + raw.slice(op.to)
  fs.writeFileSync(f, raw)
  console.log('merged into', f, '删除', ed.del.length, '重写', ed.ins.length)
}
console.log('合并组数 =', merged, ' 其中整块删（连带注释）=', fallbackDeletes)
