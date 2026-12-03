import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const {
  REQUIRED_MAJOR,
  candidates,
  majorOf,
  npmCommand,
  resolveNode24,
} = require('../scripts/with-node24.cjs')

test('Node 版本选择器能解析主版本号', () => {
  assert.equal(majorOf(process.execPath) >= 18, true)
  assert.equal(majorOf('definitely-not-a-node-binary'), 0)
})

test('Node 24 候选列表包含当前进程与平台常见路径', () => {
  const list = candidates()
  assert.ok(list.includes(process.execPath))
  assert.ok(list.length >= 1)
})

test('resolveNode24 返回满足 engines 的 24.x', () => {
  const exe = resolveNode24()
  assert.ok(exe, '当前环境必须能找到一个 Node 24')
  assert.ok(majorOf(exe) >= REQUIRED_MAJOR)
})

test('npmCommand 能找到 Node 24 对应的 npm CLI', () => {
  const exe = resolveNode24()
  assert.ok(exe)
  const npm = npmCommand(exe)
  assert.ok(npm.exe)
  assert.ok(Array.isArray(npm.args))
})
