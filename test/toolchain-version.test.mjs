/*
 * 工具链版本对齐：package.json engines、.nvmrc、.node-version 与 CI 必须指向同一个 Node 主版本。
 * 只做静态一致性，不启动 Node，避免本机版本与 CI 漂移后无人发现。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (name) => readFileSync(path.join(root, name), 'utf8').trim()
const pkg = JSON.parse(read('package.json'))
const engine = String(pkg.engines?.node || '')
const nvm = read('.nvmrc')
const nodeVersion = read('.node-version')
const ci = read('.github/workflows/ci.yml')

test('Node 主版本在 engines、版本文件与 CI 中一致', () => {
  assert.match(engine, />=24/)
  assert.match(engine, /<25/)
  assert.equal(nvm, '24')
  assert.equal(nodeVersion, '24')
  assert.match(ci, /node-version:\s*24\b/)
})
