/*
 * 第三方 vendor 门禁
 *
 * 两份音源脚本（落雪 CCNET、星海）是上游打包产物，不参与本仓 lint / 类型门，
 * 因此「没被动过」只能靠字节锁来保证：
 *   1. 文件必须存在，且 sha256 与 tools/vendor/vendor-lock.json 一致；
 *   2. 它们必须仍出现在 any 棘轮的排除名单里，避免有人把它们悄悄纳入扫描后
 *      用 any 换绿灯，或反过来把排除名单清空导致误报。
 *
 * 升级 vendor 属于显式动作：核对上游版本后运行 npm run vendor:update。
 */
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const lockPath = path.join(root, 'tools', 'vendor', 'vendor-lock.json')
const ratchetPath = path.join(root, 'scripts', 'typecheck-any-ratchet.cjs')
const update = process.argv.includes('--update')

const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
if (!Array.isArray(lock.files) || !lock.files.length) {
  console.error('[vendor] vendor-lock.json 没有任何条目')
  process.exit(1)
}

const problems = []
const next = { ...lock, files: [] }

for (const entry of lock.files) {
  const abs = path.join(root, entry.path)
  if (!fs.existsSync(abs)) {
    problems.push(`${entry.path}：文件缺失`)
    next.files.push(entry)
    continue
  }
  const buf = fs.readFileSync(abs)
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
  if (!update && (sha256 !== entry.sha256 || buf.length !== entry.bytes)) {
    problems.push(
      `${entry.path}：哈希不一致（期望 ${entry.sha256.slice(0, 12)}/${entry.bytes}B，` +
        `实际 ${sha256.slice(0, 12)}/${buf.length}B）`,
    )
  }
  next.files.push({ ...entry, sha256, bytes: buf.length })
}

// 排除名单与锁文件必须同源：两边任意一侧被改，都说明 vendor 边界发生了位移。
const ratchet = fs.readFileSync(ratchetPath, 'utf8')
const excluded = new Set(
  (ratchet.match(/const EXCLUDED = new Set\(\[([^\]]*)\]\)/) || ['', ''])[1]
    .split(',')
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean),
)
for (const entry of lock.files) {
  if (!excluded.has(entry.path)) {
    problems.push(`${entry.path}：已不在 typecheck-any-ratchet 的排除名单中，vendor 边界被改动`)
  }
}

if (update) {
  fs.writeFileSync(lockPath, `${JSON.stringify(next, null, 2)}\n`)
  console.log(`[vendor] 已重写 ${path.relative(root, lockPath)}（${next.files.length} 个文件）`)
  process.exit(0)
}

if (problems.length) {
  console.error('[vendor] 第三方脚本来源校验失败：')
  for (const line of problems) console.error(`  - ${line}`)
  console.error('[vendor] 确认是预期升级后运行 npm run vendor:update 并提交锁文件。')
  process.exit(1)
}
console.log(`[vendor] 通过：${lock.files.length} 个第三方脚本字节一致，排除名单同源`)
