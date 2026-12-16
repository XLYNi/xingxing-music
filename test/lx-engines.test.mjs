import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STAR_PATH = process.env.XINGXING_LX_SECONDARY_SCRIPT
  ? path.resolve(process.env.XINGXING_LX_SECONDARY_SCRIPT)
  : fs.existsSync(path.join(root, 'electron', 'lx', 'xinghai-music-sourcev3.2.23.js'))
    ? path.join(root, 'electron', 'lx', 'xinghai-music-sourcev3.2.23.js')
    : path.join(os.tmpdir(), 'xingxing-missing-xinghai-sample.js')

function runEnginesScript(env) {
  const script = [
    "const e = require('./electron/lx/engines.cjs')",
    'process.stdout.write(JSON.stringify({',
    '  enabled: e.getEnabledEngines().map((x) => x.id),',
    '  secondaryEnabled: e.getSecondaryEngine().enabled,',
    '  secondaryPath: e.getSecondaryEngine().path,',
    '  allowedHosts: e.getSecondaryEngine().allowedHosts,',
    '}))',
  ].join('\n')
  return JSON.parse(
    execFileSync(process.execPath, ['-e', script], {
      cwd: root,
      env,
      encoding: 'utf8',
    }),
  )
}

test('LX 引擎：默认启用 CCNET 主源与星海备用源', () => {
  const env = { ...process.env }
  delete env.XINGXING_LX_SECONDARY
  delete env.XINGXING_LX_SECONDARY_SCRIPT
  const out = runEnginesScript(env)
  assert.deepEqual(out.enabled, ['ccnet', 'xinghai'])
  assert.equal(out.secondaryEnabled, true)
})

test('LX 引擎：XINGXING_LX_SECONDARY=0 可强制关闭星海', () => {
  const env = { ...process.env, XINGXING_LX_SECONDARY: '0' }
  delete env.XINGXING_LX_SECONDARY_SCRIPT
  const out = runEnginesScript(env)
  assert.deepEqual(out.enabled, ['ccnet'])
  assert.equal(out.secondaryEnabled, false)
})

test('LX 引擎：显式脚本路径仍可覆盖星海路径', () => {
  const env = {
    ...process.env,
    XINGXING_LX_SECONDARY: '1',
    XINGXING_LX_SECONDARY_SCRIPT: STAR_PATH,
  }
  const out = runEnginesScript(env)
  assert.deepEqual(out.enabled, ['ccnet', 'xinghai'])
  assert.equal(out.secondaryEnabled, true)
  assert.equal(out.secondaryPath, STAR_PATH)
  assert.deepEqual(out.allowedHosts, [
    'yy.kxwa.top',
    'zrcdy.dpdns.org',
    'music-api.gdstudio.xyz',
    'api.chksz.com',
  ])
})

test('LX 引擎：CCNET 3.7.0 默认哈希锁定值固定', () => {
  const primary = require('../electron/lx/engines.cjs').getPrimaryEngine()
  assert.equal(primary.defaultSha256, '107c2ae0f95461ab360b7343f5507d886247734f86302f0ab422fe478e017c26')
  assert.equal(primary.file, 'CCNET.js')
  assert.equal(primary.role, 'primary')
  assert.ok(primary.bundledPath.endsWith(path.join('electron', 'lx', 'CCNET.js')))
  assert.match(primary.sourceUrl, /jsdelivr\.net\/gh\/.*@[0-9a-f]{40}\/.*CCNET\.js$/)
})

test('打包前 fetch 校验：ensureBundledScript 核对现有内置副本哈希，不匹配即拒绝', async () => {
  const { ensureBundledScript } = require('../electron/lx/engine-install.cjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-bundled-check-'))
  const bundledPath = path.join(dir, 'engine.js')
  const content = Buffer.from('// bundled engine\n')
  fs.writeFileSync(bundledPath, content)
  const sha256 = crypto.createHash('sha256').update(content).digest('hex')
  const config = {
    label: '测试引擎',
    file: 'engine.js',
    path: path.join(dir, 'runtime.js'),
    bundledPath,
    sourceUrl: 'https://example.invalid/engine.js',
    sha256,
  }
  try {
    assert.deepEqual(await ensureBundledScript(config), { ok: true, downloaded: false })
    fs.writeFileSync(bundledPath, '// tampered\n')
    await assert.rejects(() => ensureBundledScript(config), /内置副本校验失败/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('无签名的引擎覆盖被拒绝，状态不落盘', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-engine-state-'))
  const env = { ...process.env, XINGXING_DATA_DIR: dir, XINGXING_LX_SECONDARY: '0' }
  try {
    const setScript = [
      "const e = require('./electron/lx/engines.cjs')",
      'let threw = false',
      "try { e.setEngineOverride('ccnet', { version: '9.9.9', sha256: '" +
        'a'.repeat(64) +
        "' }) } catch (_) { threw = true }",
      'const p = e.getPrimaryEngine()',
      "process.stdout.write(JSON.stringify({ threw, version: p.version, sha256: p.sha256, override: e.getEngineOverride('ccnet') }))",
    ].join('\n')
    const out = JSON.parse(
      execFileSync(process.execPath, ['-e', setScript], { cwd: root, env, encoding: 'utf8' }),
    )
    assert.equal(out.threw, true)
    assert.equal(out.override, null)
    assert.equal(out.version, '3.7.0')
    assert.equal(out.sha256, '107c2ae0f95461ab360b7343f5507d886247734f86302f0ab422fe478e017c26')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('运行目录中的历史版本 CCNET 在无签名覆盖时由内置副本原位修复', (t) => {
  if (!fs.existsSync(path.join(root, 'electron', 'lx', 'CCNET.js'))) {
    t.skip('本地没有 CCNET 内置副本，跳过原位修复测试')
    return
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-engine-repair-'))
  const runtime = path.join(dir, 'lx', 'CCNET.js')
  fs.mkdirSync(path.dirname(runtime), { recursive: true })
  fs.writeFileSync(runtime, '// stale CCNET from an older installer\n', 'utf8')
  const env = { ...process.env, XINGXING_DATA_DIR: dir, XINGXING_LX_SECONDARY: '0' }
  try {
    const script = [
      "const fs = require('fs')",
      "const crypto = require('crypto')",
      "const lx = require('./electron/lxsource.cjs')",
      'lx.warmup().then((r) => {',
      "  const buf = fs.readFileSync(process.env.XINGXING_DATA_DIR + '/lx/CCNET.js')",
      "  const hash = crypto.createHash('sha256').update(buf).digest('hex')",
      '  process.stdout.write(JSON.stringify({ ok: r.ok, msg: r.msg, hash, bytes: buf.length }))',
      '}).catch((e) => { process.stdout.write(JSON.stringify({ ok: false, msg: e.message })) })',
    ].join('\n')
    const out = JSON.parse(
      execFileSync(process.execPath, ['-e', script], { cwd: root, env, encoding: 'utf8' }),
    )
    assert.equal(out.ok, true, out.msg)
    assert.equal(out.hash, '107c2ae0f95461ab360b7343f5507d886247734f86302f0ab422fe478e017c26')
    assert.equal(out.bytes, 2074519)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('LX 引擎：本地星海样本哈希与锁定值一致', (t) => {
  if (!fs.existsSync(STAR_PATH)) {
    t.skip('本地没有星海样本，跳过哈希校验')
    return
  }
  const hash = crypto.createHash('sha256').update(fs.readFileSync(STAR_PATH)).digest('hex')
  assert.equal(hash, '32354bd9c539e15c96cf3c3bbeff862ea446b17097eb40730ed0a14b3f400cee')
})

test('星海内置副本在首次启动时复制到运行目录', (t) => {
  if (!fs.existsSync(STAR_PATH)) {
    t.skip('本地没有星海内置副本，跳过复制测试')
    return
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-engine-star-'))
  const env = { ...process.env, XINGXING_DATA_DIR: dir, XINGXING_LX_SECONDARY: '1' }
  delete env.XINGXING_LX_SECONDARY_SCRIPT
  try {
    const script = [
      "const fs = require('fs')",
      "const crypto = require('crypto')",
      "const lx = require('./electron/lxsource.cjs')",
      'lx.warmup().then((r) => {',
      "  const p = process.env.XINGXING_DATA_DIR + '/lx/xinghai-music-sourcev3.2.23.js'",
      '  const buf = fs.readFileSync(p)',
      "  const hash = crypto.createHash('sha256').update(buf).digest('hex')",
      '  process.stdout.write(JSON.stringify({ ok: r.ok, msg: r.msg, hash, bytes: buf.length }))',
      '}).catch((e) => { process.stdout.write(JSON.stringify({ ok: false, msg: e.message })) })',
    ].join('\n')
    const out = JSON.parse(
      execFileSync(process.execPath, ['-e', script], { cwd: root, env, encoding: 'utf8' }),
    )
    assert.equal(out.ok, true, out.msg)
    assert.equal(out.hash, '32354bd9c539e15c96cf3c3bbeff862ea446b17097eb40730ed0a14b3f400cee')
    assert.equal(out.bytes, 25535)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
