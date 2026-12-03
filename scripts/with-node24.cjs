/*
 * 提交钩子与本地脚本的 Node 24 选择器。
 *
 * Git 钩子由用户 shell 启动，PATH 里的 node 可能不是项目要求的 24；npm 脚本
 * 再做 node:check 已经太晚。这里先用当前 node 找出一个 Node 24（优先当前进程，
 * 其次常见安装位置），再用它启动 npm，保证钩子与 CI 使用同一版本。
 */
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const REQUIRED_MAJOR = 24

/** @param {string} exe */
function majorOf(exe) {
  try {
    const r = spawnSync(exe, ['-v'], { encoding: 'utf8', windowsHide: true })
    if (r.status !== 0) return 0
    const match = /^v(\d+)\./.exec(String(r.stdout || '').trim())
    return match ? Number(match[1]) : 0
  } catch (_) {
    return 0
  }
}

function candidates() {
  const out = []
  if (process.env.XINGXING_NODE24) out.push(process.env.XINGXING_NODE24)
  out.push(process.execPath)
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
    const localAppData = process.env.LOCALAPPDATA || ''
    out.push(path.join(programFiles, 'nodejs', 'node.exe'))
    if (localAppData) out.push(path.join(localAppData, 'Programs', 'nodejs', 'node.exe'))
    out.push(path.join(process.env.USERPROFILE || '', 'scoop', 'apps', 'nodejs', 'current', 'node.exe'))
  } else {
    out.push('/usr/local/bin/node', '/usr/bin/node')
    if (process.env.HOME) out.push(path.join(process.env.HOME, '.local', 'bin', 'node'))
  }
  return [...new Set(out.filter(Boolean))]
}

function resolveNode24() {
  for (const exe of candidates()) {
    if (!fs.existsSync(exe)) continue
    if (majorOf(exe) >= REQUIRED_MAJOR) return exe
  }
  return null
}

/** @param {string} node24 */
function npmCommand(node24) {
  const nodeDir = path.dirname(node24)
  const npmCli = path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (fs.existsSync(npmCli)) return { exe: node24, args: [npmCli] }
  // POSIX 安装常把 npm 放在 /usr/bin 或 /usr/local/bin，和 node 同目录或上一级。
  const sibling = path.join(nodeDir, process.platform === 'win32' ? 'npm.cmd' : 'npm')
  if (fs.existsSync(sibling)) return { exe: sibling, args: [], shell: process.platform === 'win32' }
  return { exe: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: [], shell: true }
}

function main() {
  const node24 = resolveNode24()
  if (!node24) {
    console.error(
      `[node24] 找不到 Node ${REQUIRED_MAJOR}.x；请安装 Node ${REQUIRED_MAJOR} 或用 XINGXING_NODE24 指向 node 可执行文件。`,
    )
    process.exit(1)
  }
  const args = process.argv.slice(2)
  if (!args.length) {
    console.error('[node24] 用法：node scripts/with-node24.cjs run precommit')
    process.exit(2)
  }
  const npm = npmCommand(node24)
  const env = {
    ...process.env,
    PATH: `${path.dirname(node24)}${path.delimiter}${process.env.PATH || ''}`,
  }
  const result = spawnSync(npm.exe, [...npm.args, ...args], {
    stdio: 'inherit',
    env,
    windowsHide: true,
    shell: npm.shell === true,
  })
  process.exit(result.status == null ? 1 : result.status)
}

if (require.main === module) main()

module.exports = { REQUIRED_MAJOR, candidates, majorOf, npmCommand, resolveNode24 }
