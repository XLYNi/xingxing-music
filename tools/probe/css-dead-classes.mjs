/*
 * 找出「代码里从来没有出现过的类名」以及只由它们构成的规则（永不命中 = 死代码）。与 css-shadow / css-dead-sweep 的区别：那两个判的是「写了但被覆盖」，
 * 这个判的是「写了但根本选不到元素」。判定口径
 * - 类名来源：六个 CSS 文件里所有 `.foo` 形式的 token
 * - 代码来源：src / electron / public / index.html 全部 .js/.jsx/.mjs/.ts/.html（不含 CSS 自身）
 * - 动态拼接豁免：若代码里出现 `tone-${...}` 这类前缀插值，就把 tone-* 整族排除；后缀插值（`x-${y}-tag`）和属性值拼类名不在自动识别范围内，需人工复核，见 README。-
 * 删除口径：单选择器规则里，只要有一个类在 `:not` 之外且属于死类名，这条规则永不命中 → 可删。组规则 `A, B {…}` 必须先 `css-split-groups.mjs --all
 * --write` 拆开，否则会连坐 B。用法
 * node tools/probe/css-dead-classes.mjs # 报告死类名与待删规则
 * node tools/probe/css-dead-classes.mjs --write # 真删
 * node tools/probe/css-dead-classes.mjs --keep a,b,c # 人工豁免若干类名
 * ⚠ 切区间只能按「规则本体」(from = 上一条规则右括号之后, to = 本条右括号)，退到行首会吃掉前一条规则的
 * 收尾括号 —— 实测五个文件花括号全部失衡。删完必须跑 或等价检查。
 */
import fs from 'node:fs'
import path from 'node:path'

/*
 * 参与判定的 CSS 文件：legacy 三层按域拆分的全部文件 + 设计层单文件。
 * 重组后 legacy 文件名是域（titlebar/sidebar/…），用 glob 收，避免新增域时要改这里。
 */
const LEGACY_ROOT = 'src/legacy'
const DESIGN_FILES = [
  'src/design/tokens.css',
  'src/design/content-layer.css',
  'src/design/functional-layer.css',
]

function collectLegacyFiles() {
  const out = []
  for (const layerSlug of ['styles', 'v2', 'liquid']) {
    const dir = path.join(LEGACY_ROOT, layerSlug)
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir)) {
      if (entry.endsWith('.css')) out.push(path.join(dir, entry).replace(/\\/g, '/'))
    }
  }
  return out
}

const FILES = [...collectLegacyFiles(), ...DESIGN_FILES]
const SCAN_ROOTS = ['src', 'electron', 'public', 'index.html']
const CODE_EXT = /\.(jsx?|mjs|ts|html)$/

const WRITE = process.argv.includes('--write')
const GATE = process.argv.includes('--gate')
const keepArg = process.argv.find((a) => a.startsWith('--keep='))
const KEEP = new Set(
  keepArg
    ? keepArg
        .slice(7)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [],
)

const maskComments = (t) => {
  const o = t.split('')
  let i = 0
  while (i < o.length) {
    if (o[i] === '/' && o[i + 1] === '*') {
      let j = i
      while (j < o.length && !(o[j] === '*' && o[j + 1] === '/')) j++
      for (let k = i; k < Math.min(j + 2, o.length); k++) if (o[k] !== '\n') o[k] = ' '
      i = j + 2
    } else i++
  }
  return o.join('')
}

/* ---------- 1. CSS 里的类名 ---------- */
const cssClasses = new Set()
for (const f of FILES) {
  const code = maskComments(fs.readFileSync(f, 'utf8'))
  for (const m of code.matchAll(/\.([a-zA-Z_][\w-]*)/g)) cssClasses.add(m[1])
}

/* ---------- 2. 代码文本 ---------- */
const codeFiles = []
const walk = (p) => {
  if (!fs.existsSync(p)) return
  const st = fs.statSync(p)
  if (st.isFile()) {
    if (CODE_EXT.test(p)) codeFiles.push(p)
    return
  }
  for (const e of fs.readdirSync(p)) {
    if (e === 'node_modules' || e === '_probe') continue
    walk(path.join(p, e))
  }
}
SCAN_ROOTS.forEach(walk)
const codeText = codeFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')

/* ---------- 3. 死类名 = 字面零出现 且 不是前缀插值族 ---------- */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isDynamic = (cls) => {
  // `tone-${x}`、`.foo-${bar}`：类名的某个前缀后面紧跟 `${`。
  // 前缀必须落在"类名起点"（前面不是单词字符或连字符），否则 `stage-bar-${…}` 会把 `bar-next` 误判成动态族。
  for (let k = 3; k <= cls.length; k++) {
    const pre = cls.slice(0, k)
    if (!pre.endsWith('-')) continue
    const re = new RegExp('(^|[^\\w-])' + escapeRe(pre) + '\\$\\{')
    if (re.test(codeText)) return true
    /*
     * 字符串拼接形式：`'live-wall-chip is-' + (p.type || 'unknown')`。
     * 类名后缀在运行时才产生，静态扫描永远看不到 `is-web` 字面量。
     * 这里同样按「前缀 + ' + 」识别，前缀须落在类名起点。
     * 同时接受双引号与模板字面量的左半段。
     */
    const concatRe = new RegExp('(^|[^\\w-])' + escapeRe(pre) + '[\'"`]?\\s*\\+')
    if (concatRe.test(codeText)) return true
  }
  return false
}
const deadClasses = []
for (const c of cssClasses) {
  if (KEEP.has(c)) continue
  if (codeText.includes(c)) continue
  if (isDynamic(c)) continue
  deadClasses.push(c)
}

/* ---------- 4. 只由死类名构成的规则 ---------- */
let planned = 0
for (const f of FILES) {
  const raw = fs.readFileSync(f, 'utf8')
  const code = maskComments(raw)
  const ranges = []
  let i = 0
  while (i < code.length) {
    const b = code.indexOf('{', i)
    if (b < 0) break
    const sel = code.slice(i, b).trim()
    if (sel.startsWith('@')) {
      // 进入 @media / @supports 块（块本身不动），里面的规则照样要查
      let d = 0
      let j = b
      for (; j < code.length; j++) {
        if (code[j] === '{') d++
        else if (code[j] === '}') {
          d--
          if (d === 0) break
        }
      }
      i = b + 1
      /* 记录块边界，规则解析时遇到边界就跳过 */
      while (i < j) {
        const b2 = code.indexOf('{', i)
        if (b2 < 0 || b2 > j) break
        const sel2 = code.slice(i, b2).trim()
        if (sel2.startsWith('@')) {
          /* 嵌套 at 规则：整块跳过 */
          let d2 = 0
          let j2 = b2
          for (; j2 < code.length; j2++) {
            if (code[j2] === '{') d2++
            else if (code[j2] === '}') {
              d2--
              if (d2 === 0) break
            }
          }
          i = j2 + 1
          continue
        }
        const e2 = code.indexOf('}', b2)
        if (e2 < 0 || e2 > j) break
        const outside2 = sel2.replace(/:not\([^)]*\)/g, '')
        const cls2 = [...outside2.matchAll(/\.([\w-]+)/g)].map((m) => m[1])
        const dead2 = cls2.filter((c) => deadClasses.includes(c))
        if (dead2.length) ranges.push({ from: i, to: e2 + 1, dead: dead2 })
        i = e2 + 1
      }
      i = j + 1
      continue
    }
    const e = code.indexOf('}', b)
    if (e < 0) break
    const outside = sel.replace(/:not\([^)]*\)/g, '')
    const cls = [...outside.matchAll(/\.([\w-]+)/g)].map((m) => m[1])
    const dead = cls.filter((c) => deadClasses.includes(c))
    if (dead.length) ranges.push({ from: i, to: e + 1, dead })
    i = e + 1
  }
  if (!ranges.length) continue
  console.log(
    `${f}  待删 ${ranges.length} 条`,
    ranges
      .slice(0, 3)
      .map((r) => `[${r.dead.join(',')}]`)
      .join(' '),
  )
  planned += ranges.length
  if (!WRITE) continue
  let out = raw
  for (const r of ranges.sort((a, b2) => b2.from - a.from)) out = out.slice(0, r.from) + out.slice(r.to)
  fs.writeFileSync(f, out.replace(/\n{3,}/g, '\n\n'))
}

console.log('')
console.log(`CSS 类名 ${cssClasses.size} 个，代码侧零提及且非动态族的死类名 ${deadClasses.length} 个`)
if (deadClasses.length) console.log('  ' + deadClasses.join(' '))
console.log(WRITE ? `已删 ${planned} 条规则` : `(dry run，未改文件) 待删 ${planned} 条规则`)
if (GATE && (deadClasses.length || planned)) process.exitCode = 1
console.log('删完务必检查花括号配平 + 跑七态全属性指纹，别用像素基线（reload 噪声比被测差异大）')
