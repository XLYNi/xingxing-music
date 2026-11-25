// 一次性脚本：把 App.jsx 里 renderContent / renderStage 的页面 JSX 机械搬到 src/pages/*.jsx
// 用法：node scripts/extract-pages.cjs           # dry-run：打印每个页面的 props / imports
//       node scripts/extract-pages.cjs --write   # 真正写文件
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const appPath = path.join(root, 'src/App.jsx')
const text = fs.readFileSync(appPath, 'utf8')
const lines = text.split(/\r?\n/)
const WRITE = process.argv.includes('--write')

// ---- 1. 模块级导入：标识符 -> 来源 ----
const importMap = new Map()
const impRe = /^import\s+([\s\S]*?)\s+from\s+'([^']+)'/gm
let m
while ((m = impRe.exec(text))) {
  const body = m[1]
  const src = m[2]
  const def = body.match(/^([A-Za-z_$][\w$]*)\s*(?:,|$)/)
  if (def) importMap.set(def[1], { src, kind: 'default' })
  const named = body.match(/\{([\s\S]*?)\}/)
  if (named) {
    for (const part of named[1].split(',')) {
      const n = part.trim().split(/\s+as\s+/).pop().trim()
      if (n) importMap.set(n, { src, kind: 'named' })
    }
  }
}

// ---- 2. App 内的局部标识符（只认 2 空格缩进的顶层声明）----
const appStart = text.indexOf('export default function App() {')
if (appStart < 0) throw new Error('找不到 App 函数')
const appBody = text.slice(appStart)
const localNames = new Set()
const declRe = /^ {2}(?:const|let|var)\s+(?:\[([^\]]*)\]|\{([^}]*)\}|([A-Za-z_$][\w$]*))/gm
let d
while ((d = declRe.exec(appBody))) {
  for (const tok of ((d[1] || d[2] || d[3]) || '').match(/[A-Za-z_$][\w$]*/g) || []) {
    if (!['const', 'let', 'var', 'true', 'false', 'null'].includes(tok)) localNames.add(tok)
  }
}
const fnRe = /^ {2}(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm
let f
while ((f = fnRe.exec(appBody))) localNames.add(f[1])

// ---- 3. 页面切片（1-based，含首尾；均为 if-block / 渲染函数的内层）----
const SPECS = [
  { file: 'PlaylistPage', fn: 'PlaylistPage', label: "nav === 'playlist'", from: 887, to: 935 },
  { file: 'DownloadsPage', fn: 'DownloadsPage', label: "nav === 'downloads'", from: 938, to: 971 },
  { file: 'SearchPage', fn: 'SearchPage', label: "nav === 'all'", from: 974, to: 1022 },
  { file: 'SettingsPage', fn: 'SettingsPage', label: "nav === 'settings'", from: 1025, to: 1095 },
  { file: 'LibraryPage', fn: 'LibraryPage', label: "nav === 'library'", from: 1098, to: 1118 },
  { file: 'QueuePage', fn: 'QueuePage', label: "nav === 'queue'", from: 1121, to: 1159 },
  { file: 'HistoryPage', fn: 'HistoryPage', label: "nav === 'history'", from: 1162, to: 1175 },
  { file: 'SourcePage', fn: 'SourcePage', label: 'qq|lx|netease|qishui', from: 1178, to: 1403 },
  { file: 'StagePage', fn: 'StagePage', label: 'renderStage', from: 1432, to: 1493, jsxExpr: true },
]

function stripStrings(src) {
  return src
    .replace(/`(?:\\.|[^`\\])*`/g, (mm) => ' ' + [...mm.matchAll(/\$\{([^}]*)\}/g)].map((x) => x[1]).join(' ') + ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, ' ')
    .replace(/"(?:\\.|[^"\\])*"/g, ' ')
}
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (mm) => mm.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

const report = []
for (const s of SPECS) {
  const blockText = lines.slice(s.from - 1, s.to).join('\n')
  const codeText = stripComments(stripStrings(blockText))
  const ownDecl = new Set()
  const ownRe = /^\s*(?:const|let)\s+(?:\[([^\]]*)\]|\{([^}]*)\}|([A-Za-z_$][\w$]*))/gm
  let o
  while ((o = ownRe.exec(codeText))) {
    for (const tok of ((o[1] || o[2] || o[3]) || '').match(/[A-Za-z_$][\w$]*/g) || []) ownDecl.add(tok)
  }
  const toks = new Set(codeText.match(/(?<![.\w$])[A-Za-z_$][\w$]*/g) || [])
  const props = [...toks].filter((t) => localNames.has(t) && !ownDecl.has(t)).sort()
  const mods = [...toks].filter((t) => importMap.has(t)).sort()
  report.push({ ...s, props, mods, blockText })
}

const union = [...new Set(report.flatMap((x) => x.props))].sort()

if (!WRITE) {
  for (const r of report) {
    console.log(`\n===== ${r.file} (${r.label}) 行 ${r.from}-${r.to} =====`)
    console.log('props(' + r.props.length + '): ' + r.props.join(', '))
    console.log('imports(' + r.mods.map((n) => `${n}<-${importMap.get(n).src}`).join(', '))
  }
  console.log('\nUNION props(' + union.length + '): ' + union.join(', '))
  process.exit(0)
}

// ---- 4. 生成 src/pages/*.jsx ----
const pagesDir = path.join(root, 'src/pages')
fs.mkdirSync(pagesDir, { recursive: true })

for (const r of report) {
  // 按来源归组，生成 import 语句
  const bySrc = new Map()
  for (const n of r.mods) {
    const info = importMap.get(n)
    if (!bySrc.has(info.src)) bySrc.set(info.src, { def: null, named: [] })
    const g = bySrc.get(info.src)
    if (info.kind === 'default') g.def = n
    else g.named.push(n)
  }
  const importLines = [...bySrc.entries()].map(([src0, g]) => {
    const src = src0.startsWith('./') ? '.' + src0 : src0 // 页面在 src/pages/，相对路径上跳一层
    if (g.def && g.named.length) return `import ${g.def}, { ${g.named.join(', ')} } from '${src}'`
    if (g.def) return `import ${g.def} from '${src}'`
    return `import { ${g.named.join(', ')} } from '${src}'`
  })
  const head = [
    '// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）',
    "// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量",
    ...importLines,
  ].join('\n')

  const destructure = r.props.length ? `  const { ${r.props.join(', ')} } = p\n` : ''
  let body
  if (r.jsxExpr) {
    body = `\nexport default function ${r.fn}(p) {\n${destructure}  return (\n${r.blockText}\n  )\n}\n`
  } else {
    body = `\nexport default function ${r.fn}(p) {\n${destructure}${r.blockText}\n}\n`
  }
  fs.writeFileSync(path.join(pagesDir, r.file + '.jsx'), head + body, 'utf8')
}
console.log('written: ' + report.map((r) => r.file).join(', '))
