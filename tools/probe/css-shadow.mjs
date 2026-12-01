/* 级联遮蔽扫描：对同一选择器在一份或多份样式表里出现多次时，判断较早那条规则是否被后面的规则「逐属性同值覆盖」——被完全遮蔽即是死规则。只做静态分析，不改文件。 */
import fs from 'node:fs'

const FILES = [
  'src/styles.css',
  'src/ui-v2.css',
  'src/ui-liquid.css',
  'src/design/tokens.css',
  'src/design/content-layer.css',
  'src/design/functional-layer.css',
]

function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, '')
}

/* 后写的声明能不能赢过先写的：两边都 !important 或都不重要时才按先后；先写重要、后写不重要则先写仍赢 */
function beatsImportance(earlyVal, lateVal) {
  const early = /!important/.test(earlyVal)
  const late = /!important/.test(lateVal)
  return early === late ? true : late
}

/* 按顶层逗号切选择器列表：:is(a, b) / [attr=a,b] 里的逗号不算分隔符 */
function splitSel(head) {
  const out = []
  let depth = 0
  let cur = ''
  for (const ch of head) {
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) out.push(cur)
  return out
}

function parseRules(text, ctx = '') {
  const out = []
  let i = 0
  const s = stripComments(text)
  while (i < s.length) {
    const at = s.indexOf('{', i)
    if (at < 0) break
    const head = s.slice(i, at).trim()
    if (head.startsWith('@')) {
      // 找到配对的右括号
      let depth = 0,
        j = at
      for (; j < s.length; j++) {
        if (s[j] === '{') depth++
        else if (s[j] === '}') {
          depth--
          if (depth === 0) break
        }
      }
      const inner = s.slice(at + 1, j)
      out.push(...parseRules(inner, ctx + head + ' '))
      i = j + 1
      continue
    }
    const end = s.indexOf('}', at)
    if (end < 0) break
    const body = s.slice(at + 1, end)
    const sels = splitSel(head)
      .map((x) => x.trim().replace(/\s+/g, ' '))
      .filter(Boolean)
    const decls = {}
    for (const d of body.split(';')) {
      const t = d.trim()
      if (!t) continue
      const c = t.indexOf(':')
      if (c < 0) continue
      decls[t.slice(0, c).trim()] = t
        .slice(c + 1)
        .trim()
        .replace(/\s+!important/, ' !important')
    }
    for (const sel of sels) out.push({ sel, ctx, decls, file: null })
    i = end + 1
  }
  return out
}

const all = []
for (const f of FILES) {
  if (!fs.existsSync(f)) continue
  for (const r of parseRules(fs.readFileSync(f, 'utf8'))) {
    r.file = f
    all.push(r)
  }
}

// 只看非 @media 的顶层规则（媒体查询里的遮蔽关系受条件约束，先不动）
const top = all.filter((r) => r.ctx === '')
const bySel = new Map()
for (const r of top) {
  if (!bySel.has(r.sel)) bySel.set(r.sel, [])
  bySel.get(r.sel).push(r)
}

let dead = 0,
  partial = 0
const report = []
for (const [sel, rules] of bySel) {
  if (rules.length < 2) continue
  const laterDecls = {}
  // 从后往前：后面的规则整体对同一选择器同样生效，后写覆盖先写
  const pass = rules.slice().reverse()
  const covered = new Set()
  for (const r of pass) {
    for (const [k, v] of Object.entries(r.decls)) {
      if (covered.has(k)) continue // 已被更后面的同选择器规则覆盖
      covered.add(k)
    }
  }
  // 逐条判断：某条规则的所有属性都被「它之后」的同选择器规则覆盖 => 死规则
  // 判定按**属性名**是否被后面写过，不看值：后面写了同一个属性，值不同也照样赢（后写优先）。
  // 值不同也仍算死：后写优先，旧值不再生效；单独列出供人工核对。
  for (let idx = 0; idx < rules.length - 1; idx++) {
    const r = rules[idx]
    const after = rules.slice(idx + 1)
    const keys = Object.keys(r.decls)
    const covered = keys.filter((k) =>
      after.some((a) => k in a.decls && beatsImportance(r.decls[k], a.decls[k])),
    )
    const sameValue = keys.filter((k) => after.some((a) => a.decls[k] === r.decls[k]))
    const diffValue = covered.filter((k) => !sameValue.includes(k))
    const missing = keys.filter((k) => !covered.includes(k))
    if (keys.length && missing.length === 0) {
      dead++
      report.push([
        'DEAD  ',
        r.file + '  ' + sel,
        keys.join(',') + (diffValue.length ? '（其中值已不同的: ' + diffValue.join(',') + '）' : ''),
      ])
    } else if (covered.length > keys.length * 0.6) {
      partial++
      report.push([
        'PARTIAL',
        r.file + '  ' + sel,
        '被覆盖: ' + covered.join(',') + ' | 独有: ' + missing.join(','),
      ])
    }
  }
}

console.log('顶层重复选择器组 =', [...bySel.values()].filter((v) => v.length > 1).length)
console.log('完全遮蔽（可删） =', dead, ' 部分遮蔽 =', partial)
for (const [tag, sel, detail] of report.slice(0, 60)) console.log(tag, sel.padEnd(56), detail.slice(0, 110))
