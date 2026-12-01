import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const pkg = require('../package.json')

test('Electron fuses 关闭 Node CLI / 只从 asar 加载', () => {
  const fuses = pkg.build?.electronFuses || {}
  assert.equal(fuses.runAsNode, false, '必须关闭 runAsNode')
  assert.equal(fuses.enableNodeCliInspectArguments, false, '必须关闭 Node CLI inspect')
  assert.equal(fuses.onlyLoadAppFromAsar, true, '必须只从 asar 加载应用')
  assert.equal(fuses.enableEmbeddedAsarIntegrityValidation, true, '必须启用 asar 完整性校验')
  // utilityProcess 的权限模型依赖子进程 NODE_OPTIONS；该 fuse 不能关闭。
  assert.equal(fuses.enableNodeOptionsEnvironmentVariable, true, 'NODE_OPTIONS 需保留给子进程权限模型')
})

test('worker、QQ 依赖与渲染层静态站点必须 asarUnpack', () => {
  const unpack = pkg.build?.asarUnpack || []
  for (const entry of [
    'node_modules/qqmusic-api-enhanced/**/*',
    'electron/qrc-worker.cjs',
    'electron/lx-engine-worker.cjs',
    'dist/**/*',
  ]) {
    assert.ok(unpack.includes(entry), `asarUnpack 缺少 ${entry}`)
  }
})

test('NOTICE 不被全局 md 排除规则吃掉', () => {
  const files = pkg.build?.files || []
  assert.ok(files.includes('electron/lx/NOTICE.md'), 'build.files 未显式包含 LX NOTICE')
  assert.ok(!files.includes('!**/*.md'), '全局 md 排除规则会把 NOTICE.md 一并排除')
})

test('未使用的 GPL 依赖不回到依赖声明，QQ 依赖锁定精确版本', () => {
  const deps = pkg.dependencies || {}
  assert.equal(deps['ly-music-source'], undefined, 'ly-music-source 不应回到 dependencies')
  assert.match(deps['qqmusic-api-enhanced'] || '', /^\d+\.\d+\.\d+$/, 'QQ 音源依赖必须锁精确版本')
})
