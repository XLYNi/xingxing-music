import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const baselinePath = path.join(root, 'typecheck-any-baseline.json')

test('显式 any 预算与文件明细一致', () => {
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  const sum = Object.values(baseline.files).reduce((acc, n) => acc + Number(n), 0)
  assert.equal(sum, baseline.total)
  assert.ok(Number.isInteger(baseline.total) && baseline.total >= 0)
  // 清零后预算必须是空明细；只有还有存量时才允许记录文件数。
  if (baseline.total === 0) assert.deepEqual(baseline.files, {})
})

test('当前显式 any 未超出预算', () => {
  const run = spawnSync(process.execPath, [path.join(root, 'scripts/typecheck-any-ratchet.cjs')], {
    cwd: root,
    encoding: 'utf8',
  })
  assert.equal(run.status, 0, run.stderr || run.stdout)
  assert.match(run.stdout, /\[any-ratchet\] 通过/)
})
