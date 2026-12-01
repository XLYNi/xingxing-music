import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_LIBRARY_WATCH,
  DEFAULT_SOURCE_PREFS,
  normalizeLibraryWatch,
  normalizeSourcePrefs,
} from '../src/lib/settingsNormalize.js'

test('设置规范化：缺省音源偏好为四平台全开、固定顺序', () => {
  assert.deepEqual(normalizeSourcePrefs(null), DEFAULT_SOURCE_PREFS)
  assert.deepEqual(normalizeSourcePrefs({}), DEFAULT_SOURCE_PREFS)
  assert.deepEqual(normalizeSourcePrefs({ enabled: { tx: false } }), {
    enabled: { tx: false, wy: true, kw: true, kg: true },
    order: ['tx', 'wy', 'kw', 'kg'],
  })
})

test('设置规范化：音源顺序去重、丢弃未知平台并补齐缺项', () => {
  assert.deepEqual(normalizeSourcePrefs({ order: ['kg', 'unknown', 'kg', 'tx'] }).order, [
    'kg',
    'tx',
    'wy',
    'kw',
  ])
})

test('设置规范化：监听目录只保留非空字符串、最多 8 个', () => {
  assert.deepEqual(normalizeLibraryWatch(null), DEFAULT_LIBRARY_WATCH)
  assert.deepEqual(
    normalizeLibraryWatch({
      folders: ['  ', 'D:\\Music', 42, null, 'E:\\Songs'],
    }),
    { folders: ['D:\\Music', 'E:\\Songs'] },
  )
  const many = Array.from({ length: 12 }, (_, i) => `D:\\Music\\${i}`)
  assert.equal(normalizeLibraryWatch({ folders: many }).folders.length, 8)
})
