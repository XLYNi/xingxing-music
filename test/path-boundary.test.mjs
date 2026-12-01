import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const trustedPaths = require('../electron/store/trusted-paths.cjs')
const { sanitizeDownloadSettings, sanitizeLibraryWatchSettings } = require('../electron/store/settings.cjs')

test('未经目录选择器确认的下载目录被拒绝', () => {
  trustedPaths.clear()
  const rogue = 'C:\\Windows\\System32'
  const rejected = sanitizeDownloadSettings({ dir: rogue, concurrency: 2 }, { requireApproved: true })
  assert.notEqual(rejected.dir, rogue)
  assert.equal(rejected.concurrency, 2, '其他合法字段仍保留')

  trustedPaths.approve(rogue)
  const accepted = sanitizeDownloadSettings({ dir: rogue }, { requireApproved: true })
  assert.equal(accepted.dir, rogue)
})

test('Windows 路径大小写/尾随分隔符归一后仍命中审批', () => {
  trustedPaths.clear()
  trustedPaths.approve('C:\\Users\\Example\\Music\\')
  assert.equal(trustedPaths.isApproved('c:\\users\\example\\music'), true)
})

test('监听目录只保留已确认项，并去重/限 8 个', () => {
  trustedPaths.clear()
  const good = Array.from({ length: 10 }, (_, i) => `C:\\Music\\Folder${i}`)
  const rogue = 'C:\\Windows'
  for (const folder of good) trustedPaths.approve(folder)
  const out = sanitizeLibraryWatchSettings(
    { folders: [good[0], good[0], ...good.slice(1), rogue] },
    { requireApproved: true },
  )
  assert.equal(out.folders.length, 8)
  assert.deepEqual(out.folders.slice(0, 2), [good[0], good[1]])
  assert.ok(!out.folders.includes(rogue))
})
