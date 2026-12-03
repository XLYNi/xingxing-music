import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const strictConfig = JSON.parse(readFileSync(path.join(root, 'tsconfig.strict-ui.json'), 'utf8'))
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const baseline = JSON.parse(readFileSync(path.join(root, 'typecheck-strict-baseline.json'), 'utf8'))

test('strict-ui 对 src 全量开启 strict 与 noImplicitAny', () => {
  assert.equal(strictConfig.compilerOptions?.strict, true)
  assert.equal(strictConfig.compilerOptions?.noImplicitAny, true)
  assert.ok(strictConfig.include.includes('src/**/*.js'))
  assert.ok(strictConfig.include.includes('src/**/*.jsx'))
})

test('typecheck 会执行 strict 基线棘轮', () => {
  assert.match(pkg.scripts.typecheck, /typecheck:strict/)
  assert.match(pkg.scripts['typecheck:strict'], /typecheck-strict-ratchet/)
})

test('strict 基线记录存量文件，避免新增代码退回宽松类型', () => {
  assert.equal(baseline.config, 'tsconfig.strict-ui.json')
  assert.equal(typeof baseline.total, 'number')
  assert.equal(typeof baseline.files, 'object')
  if (baseline.total > 0) assert.ok(baseline.files['src/App.jsx'])
})
