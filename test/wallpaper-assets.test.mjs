import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { pruneAssetDirs } = require('../electron/lib/wallpaper-assets.cjs')

async function tempRoot(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'wall-assets-'))
  t.after(() => fsp.rm(root, { recursive: true, force: true }))
  return root
}

test('pruneAssetDirs：只删 keep 之外的 16 位 hex 目录', async (t) => {
  const root = await tempRoot(t)
  const keep = '0123456789abcdef'
  const stale = 'fedcba9876543210'
  await fsp.mkdir(path.join(root, keep, 'nested'), { recursive: true })
  await fsp.writeFile(path.join(root, keep, 'nested', 'a.txt'), 'keep')
  await fsp.mkdir(path.join(root, stale), { recursive: true })
  await fsp.writeFile(path.join(root, stale, 'b.txt'), 'stale')
  await fsp.mkdir(path.join(root, 'wall-project-token'))
  await fsp.writeFile(path.join(root, 'notes.txt'), 'not a dir')

  const res = await pruneAssetDirs(root, [keep.toUpperCase()])

  assert.deepEqual(res, { ok: true, removed: 1 })
  assert.equal(fs.existsSync(path.join(root, keep, 'nested', 'a.txt')), true)
  assert.equal(fs.existsSync(path.join(root, stale)), false)
  assert.equal(fs.existsSync(path.join(root, 'wall-project-token')), true)
  assert.equal(fs.existsSync(path.join(root, 'notes.txt')), true)
})

test('pruneAssetDirs：空 keep 清空所有本地 asset，但不动非 asset 目录', async (t) => {
  const root = await tempRoot(t)
  await fsp.mkdir(path.join(root, 'aaaaaaaaaaaaaaaa'))
  await fsp.mkdir(path.join(root, 'bbbbbbbbbbbbbbbb'))
  await fsp.mkdir(path.join(root, 'not-an-asset'))

  const res = await pruneAssetDirs(root, [])

  assert.equal(res.removed, 2)
  assert.equal(fs.existsSync(path.join(root, 'aaaaaaaaaaaaaaaa')), false)
  assert.equal(fs.existsSync(path.join(root, 'bbbbbbbbbbbbbbbb')), false)
  assert.equal(fs.existsSync(path.join(root, 'not-an-asset')), true)
})

test('pruneAssetDirs：非法 id 不进入 keep 集合，根目录不存在时安全返回', async (t) => {
  const root = await tempRoot(t)
  await fsp.mkdir(path.join(root, 'cccccccccccccccc'))

  const res = await pruneAssetDirs(root, ['../../../etc', 'CCCCCCCCCCCCCCCC', null, 42])

  // 大写 id 会归一化后保留；路径穿越串和 null/数字被过滤，不会扩大 keep 集合
  assert.equal(res.removed, 0)
  assert.equal(fs.existsSync(path.join(root, 'cccccccccccccccc')), true)
  assert.deepEqual(await pruneAssetDirs(path.join(root, 'missing'), []), { ok: true, removed: 0 })
})
