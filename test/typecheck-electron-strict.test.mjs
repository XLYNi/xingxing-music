import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const config = JSON.parse(fs.readFileSync(path.join(root, 'tsconfig.checkjs-electron.json'), 'utf8'))
const baseline = JSON.parse(
  fs.readFileSync(path.join(root, 'typecheck-electron-strict-baseline.json'), 'utf8'),
)
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

function walk(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.name.endsWith('.cjs')) out.push(full)
  }
  return out
}

test('Electron 全量 .cjs 进入 strict 类型配置', () => {
  assert.equal(config.compilerOptions.checkJs, true)
  assert.equal(config.compilerOptions.strict, true)
  assert.equal(config.compilerOptions.noImplicitAny, true)
  assert.deepEqual(config.include, ['electron/**/*.cjs'])
})

test('strict 棘轮覆盖全部 Electron 模块且只允许诊断减少', () => {
  assert.equal(baseline.config, 'tsconfig.checkjs-electron.json')
  assert.ok(Number.isInteger(baseline.total) && baseline.total >= 0)
  if (baseline.total > 0) assert.ok(Object.keys(baseline.files).length > 0)
  else assert.deepEqual(baseline.files, {})
  assert.match(pkg.scripts['typecheck:strict:electron'], /tsconfig\.checkjs-electron\.json/)
  assert.match(pkg.scripts.typecheck, /typecheck:strict:electron/)
})

test('Electron strict 没有用 @ts-nocheck 绕过', () => {
  const files = walk(path.join(root, 'electron'))
  assert.ok(files.length > 60)
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /@ts-nocheck/, path.relative(root, file))
  }
})
