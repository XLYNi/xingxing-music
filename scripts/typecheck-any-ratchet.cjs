/*
 * 显式 any 预算。
 *
 * strict 全量清零只保证“没有隐式 any、空值检查通过”；JSDoc / 断言里的显式 any
 * 仍会把运行时形状检查关掉。这里按文件锁住显式 any 的行数：只能减少，新增即失败。
 *
 * 更新预算：node scripts/typecheck-any-ratchet.cjs --update
 */
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
// 渲染层与主进程都要扫：Electron 的 .cjs 同样是手写 JSDoc，漏扫就会让 any 在门禁外回涨。
// 两个第三方单文件引擎保持原样，不属于本仓维护范围，扫描时按相对路径排除。
const scanRoots = [path.join(root, 'src'), path.join(root, 'electron')]
const EXCLUDED = new Set(['electron/lx/CCNET.js', 'electron/lx/xinghai-music-sourcev3.2.22.js'])
const BASELINE_CONFIG =
  'src/**/*.{js,jsx,ts,tsx} + electron/**/*.{cjs,js}（排除第三方 vendor：electron/lx/CCNET.js、electron/lx/xinghai-music-sourcev3.2.22.js）'
const baselinePath = path.join(root, 'typecheck-any-baseline.json')
const update = process.argv.includes('--update')

// 与人工审计口径一致：只看类型位置的 any（参数/返回/属性/断言/数组），
// 不把注释散文里的英文 any 算进来。
const ANY_LINE =
  /(?::\s*any\b|@(?:param|returns?|type|typedef|property)\s*\{[^}]*\bany\b|<any>|\bas any\b|\bany\[\]|Ref<any>|SetStateAction<any>|MutableRefObject<any>)/

function walk(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (/\.(?:js|jsx|ts|tsx|cjs|mjs)$/.test(entry.name)) out.push(full)
  }
  return out
}

const current = {}
let total = 0
for (const file of scanRoots.flatMap((dir) => walk(dir))) {
  const rel = path.relative(root, file).replaceAll('\\', '/')
  if (EXCLUDED.has(rel)) continue
  const count = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => ANY_LINE.test(line)).length
  if (count > 0) {
    current[rel] = count
    total += count
  }
}

if (update) {
  const payload = {
    config: BASELINE_CONFIG,
    metric: 'explicit-any-lines',
    total,
    files: current,
  }
  fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`)
  console.log(`[any-ratchet] 已写入预算：${total} 行显式 any，${Object.keys(current).length} 个文件`)
  process.exit(0)
}

if (!fs.existsSync(baselinePath)) {
  console.error('[any-ratchet] 缺少 typecheck-any-baseline.json，先运行 --update')
  process.exit(1)
}
const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
const allowed = baseline.files || {}
const failures = []
for (const [file, count] of Object.entries(current)) {
  const budget = Number(allowed[file] || 0)
  if (count > budget) failures.push(`${file}：${budget} → ${count}`)
}
if (total > Number(baseline.total || 0)) {
  failures.push(`总计：${baseline.total} → ${total}`)
}

if (failures.length) {
  console.error(`\n[any-ratchet] 显式 any 超出预算（${failures.length} 项）：`)
  for (const line of failures) console.error(`  - ${line}`)
  console.error('\n请把新增的 any 改成具体类型或 unknown；不要直接调高预算掩盖。')
  process.exit(1)
}

const reduced = Number(baseline.total || 0) - total
console.log(
  `[any-ratchet] 通过：存量 ${total} 行显式 any，未新增诊断${reduced > 0 ? `（已减少 ${reduced} 行，可运行 --update 收紧预算）` : ''}`,
)
