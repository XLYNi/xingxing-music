import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const { visualLxSearchFixture } = require('../electron/lib/visual-search-fixture.cjs')

test('视觉搜索 fixture 覆盖多来源、封面与分页', () => {
  const all = visualLxSearchFixture()
  assert.equal(all.ok, true)
  assert.equal(all.list.length, 4)
  assert.equal(all.hasMore, true)
  assert.ok(all.total > all.list.length)
  assert.deepEqual([...new Set(all.list.map((t) => t.platform))].sort(), ['kw', 'tx'])
  for (const track of all.list) {
    assert.ok(track.key && track.title && track.artist, track)
    assert.match(String(track.image), /^data:image\/svg\+xml,/)
  }
  assert.deepEqual(
    visualLxSearchFixture('kw').list.map((t) => t.platform),
    ['kw', 'kw'],
  )
})

test('fixture 只从主进程注入，沙箱 preload 不 require 本地模块', () => {
  const preload = fs.readFileSync(path.join(root, 'electron/preload.cjs'), 'utf8')
  const lxsource = fs.readFileSync(path.join(root, 'electron/lxsource.cjs'), 'utf8')
  // 主窗口 sandbox:true，preload 只能加载 electron 内置模块；本地 require 会让整个
  // contextBridge API 消失，视觉巡检就只能拍到“请在桌面应用中使用”的降级页。
  assert.doesNotMatch(preload, /require\(['"]\.\//)
  assert.match(lxsource, /XINGXING_FIXTURE/)
  assert.match(lxsource, /visualLxSearchFixture/)
})
