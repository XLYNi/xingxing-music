import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { compareVersions, parseCcnetMeta, parseXinghaiVersPage } = require('../electron/lx/updates.cjs')

test('LX 更新：版本比较按数字段处理', () => {
  assert.equal(compareVersions('3.7.0', '3.6.1'), 1)
  assert.equal(compareVersions('3.2.9', '3.2.23'), -1)
  assert.equal(compareVersions('v3.2.23', '3.2.23'), 0)
  assert.equal(compareVersions('3.2.23.1', '3.2.23'), 1)
})

test('LX 更新：解析 CCNET 文件头版本与构建号', () => {
  const meta = parseCcnetMeta(`/**
 * @name CCNET-quiet
 * @description 合并 27 个明文音源
 * @version 3.7.0
 * @author CCNET
 * build: 20261119.131629
 */
/* CCNET-BUILD {"contract": 2, "sources": 27} */`)
  assert.equal(meta.name, 'CCNET-quiet')
  assert.equal(meta.version, '3.7.0')
  assert.equal(meta.build, '20261119.131629')
  assert.equal(meta.sources, 27)
})

test('LX 更新：星海只解析“标准版”的当前版本', () => {
  const html = `
    <div class="sub-block-title">MusicFree</div>
    <div class="version-section"><h3>📦 正式版本 - 1.0.4</h3>
      <table><tbody><tr><td>other.js</td><td>v1.0.4</td><td>2026-01-01</td>
      <td><a href="https://example.com/other.js">下载</a></td></tr></tbody></table></div>
    <div class="sub-block-title">标准版</div>
    <div class="version-section"><h3>📦 正式版本 - v3.2.23</h3>
      <table><thead><tr><th>文件名</th></tr></thead><tbody><tr>
        <td>xinghai-music-sourcev3.2.23.js</td><td>v3.2.23</td><td>2026-11-27 00:13</td>
        <td><a href="https://zrcdy.dpdns.org/lx/xinghai-music-sourcev3.2.23.js">下载</a></td>
      </tr></tbody></table></div>
  `
  const meta = parseXinghaiVersPage(html)
  assert.equal(meta.version, '3.2.23')
  assert.equal(meta.fileName, 'xinghai-music-sourcev3.2.23.js')
  assert.equal(meta.updatedAt, '2026-11-27 00:13')
  assert.equal(meta.downloadUrl, 'https://zrcdy.dpdns.org/lx/xinghai-music-sourcev3.2.23.js')
})

test('LX 更新：缺少标准版段落时拒绝猜测', () => {
  assert.throws(() => parseXinghaiVersPage('<div class="sub-block-title">MusicFree</div>'), /标准版/)
})
