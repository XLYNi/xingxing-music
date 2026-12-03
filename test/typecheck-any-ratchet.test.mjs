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

test('预算范围同时覆盖渲染层与主进程', () => {
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  assert.match(baseline.config, /src\/\*\*/)
  assert.match(baseline.config, /electron\/\*\*\/\*\.\{cjs,js\}/)
  // 扫描器实际会扫 .js；配置口径不能只写 .cjs，否则桌面歌词等项目脚本被误认为在门禁外。
  assert.match(baseline.config, /排除第三方 vendor/)
  assert.match(baseline.config, /electron\/lx\/CCNET\.js/)
  assert.match(baseline.config, /electron\/lx\/xinghai-music-sourcev3\.2\.22\.js/)
})

test('第三方单文件引擎被扫描器显式排除', () => {
  const source = fs.readFileSync(path.join(root, 'scripts/typecheck-any-ratchet.cjs'), 'utf8')
  assert.match(source, /const EXCLUDED = new Set/)
  assert.match(source, /'electron\/lx\/CCNET\.js'/)
  assert.match(source, /'electron\/lx\/xinghai-music-sourcev3\.2\.22\.js'/)
  assert.match(source, /if \(EXCLUDED\.has\(rel\)\) continue/)
})

test('Electron 里新增显式 any 会被门禁拦下', () => {
  // 之前 Electron 不在扫描范围，清完 any 也没有任何机制防回涨；这条守住扫描根不被改窄。
  const probe = path.join(root, 'electron', '_any_ratchet_probe.cjs')
  try {
    fs.writeFileSync(probe, '/** @param {any} value */\nmodule.exports = {}\n')
    const run = spawnSync(process.execPath, [path.join(root, 'scripts/typecheck-any-ratchet.cjs')], {
      cwd: root,
      encoding: 'utf8',
    })
    assert.notEqual(run.status, 0, 'Electron 目录的显式 any 应使预算失败')
    assert.match(run.stderr + run.stdout, /_any_ratchet_probe\.cjs/)
  } finally {
    fs.rmSync(probe, { force: true })
  }
})
