/*
 * Node 版本护栏。
 *
 * Agent 沙箱的 PATH 可能先命中旧版 Node；直接跑 `node` 时如果只依赖 engines，
 * npm 只会在 install 阶段警告，质量门仍可能在错误版本上执行。这里把版本检查
 * 做成显式的预检脚本，挂到 test/typecheck/build/dev/dist 前，错误版本立即失败。
 */
const MIN_MAJOR = 24
const MAX_MAJOR_EXCLUSIVE = 25

function checkNodeVersion(version = process.versions.node) {
  const major = Number.parseInt(String(version).split('.')[0], 10)
  if (!Number.isInteger(major)) {
    return { ok: false, message: `无法识别 Node 版本：${version}` }
  }
  if (major < MIN_MAJOR || major >= MAX_MAJOR_EXCLUSIVE) {
    return {
      ok: false,
      message: `需要 Node ${MIN_MAJOR}.x（当前 ${version}）。请把 Node ${MIN_MAJOR} 放到 PATH 最前面后重试。`,
    }
  }
  return { ok: true, message: `Node ${version}` }
}

if (require.main === module) {
  const result = checkNodeVersion(process.argv[2] || process.versions.node)
  if (!result.ok) {
    console.error(`[node-guard] ${result.message}`)
    process.exit(1)
  }
  console.log(`[node-guard] ${result.message}`)
}

module.exports = { checkNodeVersion, MIN_MAJOR, MAX_MAJOR_EXCLUSIVE }
