import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const modulePath = path.join(root, 'electron', 'data-path.cjs')

function run(env) {
  const code = `const dp = require(${JSON.stringify(modulePath)}); console.log(dp.dataDir())`
  const out = spawnSync(process.execPath, ['-e', code], {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  })
  assert.equal(out.status, 0, out.stderr)
  return out.stdout.trim()
}

test('XINGXING_DATA_DIR 优先，且纯 Node 不回退项目根', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-data-path-'))
  assert.equal(run({ XINGXING_DATA_DIR: dir }), dir)
  const fallback = run({ XINGXING_DATA_DIR: '' })
  assert.equal(path.resolve(fallback), path.join(os.tmpdir(), 'xingxing-music-data'))
  assert.notEqual(path.resolve(fallback), root)
})
