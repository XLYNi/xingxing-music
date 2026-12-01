import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function runScript(script, env) {
  return JSON.parse(
    execFileSync(process.execPath, ['-e', script], {
      cwd: root,
      env,
      encoding: 'utf8',
    }),
  )
}

test('自定义音源：导入只保存不启用，重复导入复用同一条目，可启停和删除', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-custom-engine-'))
  const source = path.join(dir, 'my-source.js')
  const script = [
    '/**',
    ' * @name 测试音源',
    ' * @version 2.3.4',
    ' * @author tester',
    ' * @description 用于测试的自定义音源',
    ' */',
    "lx.on('request', async () => ({ url: 'https://cdn.example.com/a.mp3' }))",
    "lx.send('inited', { sources: { tx: { name: '测试', type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } } })",
  ].join('\n')
  fs.writeFileSync(source, script, 'utf8')
  const env = { ...process.env, XINGXING_DATA_DIR: dir, CUSTOM_SOURCE: source }

  try {
    const out = runScript(
      [
        "const fs = require('fs')",
        "const crypto = require('crypto')",
        "const c = require('./electron/lx/custom-engines.cjs')",
        ';(async () => {',
        '  const first = await c.importScriptFile(process.env.CUSTOM_SOURCE)',
        '  const again = await c.importScriptFile(process.env.CUSTOM_SOURCE)',
        '  const listBefore = c.listCustomEngines()',
        '  const configBefore = c.getCustomEngine(first.engine.id)',
        '  const enabledBefore = c.getEnabledCustomEngines()',
        '  const turnedOn = c.setCustomEngineEnabled(first.engine.id, true)',
        '  const enabledAfter = c.getEnabledCustomEngines()',
        "  const savedPlatforms = c.setCustomEnginePlatforms(first.engine.id, ['tx', 'tx', 'wy'])",
        '  const existsBefore = fs.existsSync(configBefore.path)',
        "  fs.writeFileSync(configBefore.path, 'tampered')",
        '  const tamperedList = c.listCustomEngines()',
        '  const repaired = await c.importScriptFile(process.env.CUSTOM_SOURCE)',
        "  const repairedHash = crypto.createHash('sha256').update(fs.readFileSync(configBefore.path)).digest('hex')",
        '  fs.rmSync(configBefore.path)',
        '  const missingList = c.listCustomEngines()',
        '  const restored = await c.importScriptFile(process.env.CUSTOM_SOURCE)',
        '  const restoredExists = fs.existsSync(configBefore.path)',
        '  const turnedOff = c.setCustomEngineEnabled(first.engine.id, false)',
        '  const removed = c.removeCustomEngine(first.engine.id)',
        '  const listAfter = c.listCustomEngines()',
        '  const existsAfter = fs.existsSync(configBefore.path)',
        "  const hash = crypto.createHash('sha256').update(fs.readFileSync(process.env.CUSTOM_SOURCE)).digest('hex')",
        '  process.stdout.write(JSON.stringify({',
        '    first, again, listBefore, configBefore, enabledBefore, turnedOn, enabledAfter,',
        '    savedPlatforms, repaired, repairedHash, restored, restoredExists, turnedOff, removed, listAfter, existsBefore, existsAfter, hash, tamperedList, missingList,',
        '  }))',
        '})().catch((err) => { process.stdout.write(JSON.stringify({ error: err.message })); process.exitCode = 1 })',
      ].join('\n'),
      env,
    )

    assert.equal(out.error, undefined, out.error)
    assert.equal(out.first.duplicate, false)
    assert.equal(out.first.engine.enabled, false)
    assert.equal(out.first.engine.integrityOk, true)
    assert.equal(out.first.engine.label, '测试音源')
    assert.equal(out.first.engine.version, '2.3.4')
    assert.equal(out.first.engine.size, Buffer.byteLength(script))
    assert.equal(out.first.engine.sha256, out.hash)
    assert.equal(out.again.duplicate, true)
    assert.equal(out.again.engine.id, out.first.engine.id)
    assert.equal(out.listBefore.length, 1)
    assert.equal(out.listBefore[0].enabled, false)
    assert.equal(out.configBefore.role, 'custom')
    assert.equal(out.configBefore.enabled, false)
    assert.deepEqual(out.configBefore.allowedHosts, [])
    assert.equal(out.existsBefore, true)
    assert.equal(out.tamperedList[0].integrityOk, false)
    assert.equal(out.tamperedList[0].fileExists, true)
    assert.equal(out.missingList[0].fileExists, false)
    assert.equal(out.repaired.duplicate, true)
    assert.equal(out.repaired.engine.integrityOk, true)
    assert.equal(out.repairedHash, out.first.engine.sha256)
    assert.equal(out.restored.duplicate, true)
    assert.equal(out.restored.engine.fileExists, true)
    assert.equal(out.restoredExists, true)
    assert.equal(out.existsAfter, false)
    assert.equal(out.enabledBefore.length, 0)
    assert.equal(out.turnedOn.enabled, true)
    assert.equal(out.enabledAfter.length, 1)
    assert.equal(out.enabledAfter[0].id, out.first.engine.id)
    assert.deepEqual(out.savedPlatforms.platforms, ['tx', 'wy'])
    assert.equal(out.turnedOff.enabled, false)
    assert.equal(out.removed.id, out.first.engine.id)
    assert.deepEqual(out.listAfter, [])
    assert.equal(fs.existsSync(path.join(dir, 'lx', 'custom-engines', `${out.first.engine.id}.js`)), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('自定义音源：语法错误在导入阶段被拒绝，不写入列表', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-custom-engine-bad-'))
  const source = path.join(dir, 'broken.js')
  fs.writeFileSync(source, 'function broken( {', 'utf8')
  const env = { ...process.env, XINGXING_DATA_DIR: dir, CUSTOM_SOURCE: source }
  try {
    const out = runScript(
      [
        "const c = require('./electron/lx/custom-engines.cjs')",
        ';(async () => {',
        '  try {',
        '    await c.importScriptFile(process.env.CUSTOM_SOURCE)',
        '    process.stdout.write(JSON.stringify({ ok: true }))',
        '  } catch (err) {',
        '    process.stdout.write(JSON.stringify({ ok: false, msg: err.message, list: c.listCustomEngines() }))',
        '  }',
        '})()',
      ].join('\n'),
      env,
    )
    assert.equal(out.ok, false)
    assert.match(out.msg, /语法错误/)
    assert.deepEqual(out.list, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('自定义音源：状态文件损坏时先备份，再按空列表启动', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-custom-engine-corrupt-'))
  const stateDir = path.join(dir, 'lx', 'custom-engines')
  fs.mkdirSync(stateDir, { recursive: true })
  fs.writeFileSync(path.join(stateDir, 'custom-engines.json'), '{broken', 'utf8')
  const env = { ...process.env, XINGXING_DATA_DIR: dir }
  try {
    const out = runScript(
      [
        "const fs = require('fs')",
        "const path = require('path')",
        "const c = require('./electron/lx/custom-engines.cjs')",
        'const list1 = c.listCustomEngines()',
        'const list2 = c.listCustomEngines()',
        "const files = fs.readdirSync(path.join(process.env.XINGXING_DATA_DIR, 'lx', 'custom-engines'))",
        'process.stdout.write(JSON.stringify({ list1, list2, files }))',
      ].join('\n'),
      env,
    )
    assert.deepEqual(out.list1, [])
    assert.deepEqual(out.list2, [])
    assert.equal(out.files.filter((name) => name.includes('.corrupt-')).length, 1)
    assert.ok(out.files.includes('custom-engines.json'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('自定义音源：只接受 .js 文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-custom-engine-ext-'))
  const source = path.join(dir, 'not-a-source.txt')
  fs.writeFileSync(source, 'lx.send("inited", { sources: {} })', 'utf8')
  const env = { ...process.env, XINGXING_DATA_DIR: dir, CUSTOM_SOURCE: source }
  try {
    const out = runScript(
      [
        "const c = require('./electron/lx/custom-engines.cjs')",
        ';(async () => {',
        '  try {',
        '    await c.importScriptFile(process.env.CUSTOM_SOURCE)',
        '    process.stdout.write(JSON.stringify({ ok: true }))',
        '  } catch (err) {',
        '    process.stdout.write(JSON.stringify({ ok: false, msg: err.message, list: c.listCustomEngines() }))',
        '  }',
        '})()',
      ].join('\n'),
      env,
    )
    assert.equal(out.ok, false)
    assert.match(out.msg, /\.js/)
    assert.deepEqual(out.list, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
