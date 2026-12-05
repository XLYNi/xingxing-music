/*
 * 第三方 vendor 脚本的边界测试
 *
 * 锁文件、any 棘轮排除名单、package.json 测试链三处必须同源：
 * 任何一处被单独改动（改字节、把 vendor 拉进扫描、把门禁从测试链摘掉）都要在这里失败。
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const root = path.join(import.meta.dirname, '..')
const lock = JSON.parse(fs.readFileSync(path.join(root, 'tools/vendor/vendor-lock.json'), 'utf8'))
const ratchet = fs.readFileSync(path.join(root, 'scripts/typecheck-any-ratchet.cjs'), 'utf8')
const baseline = JSON.parse(fs.readFileSync(path.join(root, 'typecheck-any-baseline.json'), 'utf8'))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

const VENDOR_PATHS = ['electron/lx/CCNET.js', 'electron/lx/xinghai-music-sourcev3.2.22.js']

test('锁文件恰好覆盖两份第三方脚本', () => {
  const paths = lock.files.map((f) => f.path).sort()
  assert.deepEqual(paths, [...VENDOR_PATHS].sort())
})

test('第三方脚本字节与锁文件一致', (t) => {
  /*
   * 这两个引擎文件按 .gitignore 不入库，CI 检出后本来就不存在，
   * 没文件可校验时跳过而不是判红；本地放了引擎才会真正比对字节。
   */
  const present = lock.files.filter((entry) => fs.existsSync(path.join(root, entry.path)))
  if (!present.length) {
    t.skip('本地与 CI 均未安装 vendor 脚本，跳过字节校验')
    return
  }
  for (const entry of present) {
    const buf = fs.readFileSync(path.join(root, entry.path))
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
    assert.equal(sha256, entry.sha256, `${entry.path} 的哈希与锁文件不一致`)
    assert.equal(buf.length, entry.bytes, `${entry.path} 的字节数与锁文件不一致`)
  }
})

test('第三方脚本仍在 any 棘轮排除名单中', () => {
  const excluded = (ratchet.match(/const EXCLUDED = new Set\(\[([^\]]*)\]\)/) || ['', ''])[1]
  for (const file of VENDOR_PATHS) {
    assert.ok(excluded.includes(file), `${file} 已不在 EXCLUDED 中`)
  }
})

test('any 棘轮基线里不出现第三方脚本', () => {
  const files = Object.keys(baseline.files || baseline)
  for (const file of VENDOR_PATHS) {
    assert.ok(!files.includes(file), `${file} 不应进入 any 基线`)
  }
})

test('测试链仍然串上 vendor 门禁', () => {
  assert.match(pkg.scripts.test, /vendor-check\.cjs/, 'npm test 必须包含 vendor-check')
})
