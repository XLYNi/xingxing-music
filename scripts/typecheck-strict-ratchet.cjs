/*
 * strict 基线棘轮。
 *
 * `tsconfig.strict-ui.json` 已经把 src 全量打开 strict；存量代码仍有大量
 * 历史诊断，不能靠 `// @ts-nocheck` 或关配置假装通过。这里按“文件 + 错误码”
 * 记录当前基线：存量诊断允许逐步减少，任何新增文件或新增诊断都会让质量门失败。
 *
 * 更新基线：node scripts/typecheck-strict-ratchet.cjs --update
 * 指定配置：node scripts/typecheck-strict-ratchet.cjs --config <tsconfig> --baseline <json>
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const argv = process.argv.slice(2)
function argValue(name) {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : ''
}
const config = argValue('--config') || 'tsconfig.strict-ui.json'
const baselinePath = path.join(root, argValue('--baseline') || 'typecheck-strict-baseline.json')
const tscPath = require.resolve('typescript/bin/tsc')
const update = argv.includes('--update')

function runTsc() {
  const result = spawnSync(process.execPath, [tscPath, '-p', config, '--pretty', 'false'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  if (result.error) throw result.error
  const output = `${result.stdout || ''}${result.stderr || ''}`
  if (result.status !== 0 && !/error TS\d+:/.test(output)) {
    throw new Error(`tsc 退出码 ${result.status}，但没有可解析的类型诊断：\n${output.slice(0, 2000)}`)
  }
  return output
}

function parseDiagnostics(output) {
  const files = {}
  const pattern = /^(.+?)\(\d+,\d+\): error (TS\d+):/gm
  let match
  while ((match = pattern.exec(output))) {
    const file = match[1].replaceAll('\\', '/')
    const code = match[2]
    files[file] ||= {}
    files[file][code] = (files[file][code] || 0) + 1
  }
  return files
}

function sortFiles(files) {
  return Object.fromEntries(
    Object.entries(files)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([file, codes]) => [
        file,
        Object.fromEntries(Object.entries(codes).sort(([a], [b]) => a.localeCompare(b))),
      ]),
  )
}

function count(files) {
  return Object.values(files).reduce(
    (total, codes) => total + Object.values(codes).reduce((sum, n) => sum + n, 0),
    0,
  )
}

let actual
try {
  actual = parseDiagnostics(runTsc())
} catch (err) {
  console.error(`[strict-ratchet] 无法执行 strict 检查：${err.message}`)
  process.exit(1)
}

if (update) {
  const payload = {
    config,
    typescript: require('typescript/package.json').version,
    total: count(actual),
    files: sortFiles(actual),
  }
  fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`)
  console.log(`[strict-ratchet] 已写入基线：${payload.total} 条诊断，${Object.keys(actual).length} 个文件`)
  process.exit(0)
}

if (!fs.existsSync(baselinePath)) {
  console.error(`[strict-ratchet] 缺少基线 ${path.basename(baselinePath)}，先运行 --update`)
  process.exit(1)
}

const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
const regressions = []
for (const [file, codes] of Object.entries(actual)) {
  for (const [code, n] of Object.entries(codes)) {
    const allowed = baseline.files?.[file]?.[code] || 0
    if (n > allowed) regressions.push(`${file} ${code}: ${allowed} -> ${n}`)
  }
}

if (regressions.length) {
  console.error(`[strict-ratchet] 新增 ${regressions.length} 处 strict 诊断：`)
  for (const item of regressions.slice(0, 40)) console.error(`  ${item}`)
  if (regressions.length > 40) console.error(`  …还有 ${regressions.length - 40} 处`)
  process.exit(1)
}

const before = Number(baseline.total) || count(baseline.files || {})
const after = count(actual)
const reduced = before - after
console.log(
  `[strict-ratchet] 通过：存量 ${after} 条${reduced > 0 ? `（已减少 ${reduced} 条）` : ''}，未新增诊断`,
)
