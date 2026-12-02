import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveLibraryTrack } from '../src/lib/libraryTarget.js'

const list = [
  { key: 'local:D:\\Music\\A.flac', title: 'A' },
  { key: 'local:D:\\Music\\B.flac', title: 'B' },
  { key: 'local:D:\\Music\\C.flac', title: 'C' },
]

test('曲库删除目标：按 key 命中真实条目，不受视图下标影响', () => {
  assert.equal(resolveLibraryTrack(list, list[2].key)?.title, 'C')
  assert.equal(resolveLibraryTrack(list, 'local:D:\\Music\\B.flac')?.title, 'B')
  assert.equal(resolveLibraryTrack(list, 'local:D:\\Music\\missing.flac'), null)
})

test('曲库删除目标：旧数字下标仍按全量曲库解释', () => {
  assert.equal(resolveLibraryTrack(list, 1)?.title, 'B')
  assert.equal(resolveLibraryTrack(list, -1), null)
  assert.equal(resolveLibraryTrack(list, 99), null)
})

test('曲库删除目标：脏参数不会误删', () => {
  assert.equal(resolveLibraryTrack(null, 0), null)
  assert.equal(resolveLibraryTrack(list, ''), null)
  assert.equal(resolveLibraryTrack(list, null), null)
})
