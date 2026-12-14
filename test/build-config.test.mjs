import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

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

test('安装包只保留中英文 Electron locale，避免 55 份语言包全量入包', () => {
  assert.deepEqual(pkg.build?.electronLanguages, ['zh-CN', 'en-US'])
})

test('worker 与 QQ 依赖必须 asarUnpack，渲染层留在 asar 内', () => {
  const unpack = pkg.build?.asarUnpack || []
  for (const entry of [
    'node_modules/qqmusic-api-enhanced/**/*',
    'electron/qrc-worker.cjs',
    'electron/lx-engine-worker.cjs',
  ]) {
    assert.ok(unpack.includes(entry), `asarUnpack 缺少 ${entry}`)
  }
  assert.ok(!unpack.includes('dist/**/*'), 'dist 不能解包，否则渲染层绕过 asar 完整性校验')
})

test('渲染层从 asar 内加载，不再指向 app.asar.unpacked', () => {
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8')
  assert.match(
    main,
    /const distDir = path\.join\(__dirname, '\.\.\/dist'\)/,
    'distDir 必须指向 __dirname/../dist',
  )
  assert.doesNotMatch(main, /app\.asar\.unpacked['"],\s*['"]dist/, '渲染层不能继续从 app.asar.unpacked 读取')
})

test('NOTICE 不被全局 md 排除规则吃掉', () => {
  const files = pkg.build?.files || []
  assert.ok(files.includes('electron/lx/NOTICE.md'), 'build.files 未显式包含 LX NOTICE')
  assert.ok(!files.includes('!**/*.md'), '全局 md 排除规则会把 NOTICE.md 一并排除')
})

test('未使用的 GPL 依赖不回到依赖声明，音源依赖全部锁定精确版本', () => {
  const deps = pkg.dependencies || {}
  assert.equal(deps['ly-music-source'], undefined, 'ly-music-source 不应回到 dependencies')
  assert.match(deps['qqmusic-api-enhanced'] || '', /^\d+\.\d+\.\d+$/, 'QQ 音源依赖必须锁精确版本')
  assert.match(deps['qishui-music-api'] || '', /^\d+\.\d+\.\d+$/, '汽水音源依赖必须锁精确版本')
})

test('CI 复用完整 test 脚本，并锁定 Node 24 运行时', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
  const requiredNodeMajor = 24
  assert.equal(
    pkg.engines?.node,
    `>=${requiredNodeMajor} <${requiredNodeMajor + 1}`,
    'package.json engines 应锁定 Node 24 大版本',
  )
  assert.match(
    ci,
    new RegExp(`node-version:\\s*${requiredNodeMajor}\\b`),
    'CI Node 版本应与 engines 保持一致',
  )
  assert.match(ci, /run:\s*npm run test/, 'CI 必须复用 npm run test')
  assert.doesNotMatch(ci, /node --test test\//, 'CI 不应再手工枚举测试文件')
  assert.match(pkg.scripts?.test || '', /test\/\*\.test\.mjs/, 'test 脚本应自动发现全部测试')
})

test('生产构建保留隐藏 sourcemap，崩溃栈可映射但不公开引用', () => {
  const vite = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8')
  assert.match(vite, /sourcemap:\s*'hidden'/, '生产构建应生成 hidden sourcemap')
})

test('sourcemap 不进入安装包', () => {
  const files = pkg.build?.files || []
  const includeAt = files.indexOf('dist/**/*')
  const excludeAt = files.indexOf('!dist/**/*.map')
  assert.ok(includeAt >= 0, 'build.files 应包含 dist')
  assert.ok(excludeAt > includeAt, 'build.files 必须在 dist 之后排除 dist/**/*.map')
})
