/**
 * 桌面歌词整首统一字号：版权/词曲/编曲/OP/发行等元数据行不能参与最长句计算。
 * 这些行可能长达 60+ 字，卷进 ensureSongSize 会把整首歌压到最小字号。
 *
 * desktop-lyrics-window.js 是歌词窗的经典脚本，直接在源文件里取纯函数做回归，
 * 避免为了测试把 DOM 脚本改造成模块。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(root, 'electron', 'desktop-lyrics-window.js'), 'utf8')
const start = source.indexOf('function isLyricMetaLine')
const end = source.indexOf(
  '/** @param {string} text @param {number} max @param {number} min @param {number} avail */',
  start,
)
assert.ok(start >= 0 && end > start, 'desktop-lyrics-window.js 应保留 isLyricMetaLine 纯函数')

const sandbox = {}
vm.runInNewContext(source.slice(start, end) + '\nthis.isLyricMetaLine = isLyricMetaLine', sandbox)

test('桌面歌词：版权声明与制作信息不参与整首字号基准', () => {
  const check = sandbox.isLyricMetaLine
  for (const text of [
    '【未经著作权人许可不得商业化翻唱翻录或使用。未经授权，本作品禁止用于人工智能(AI)相关一切行为，版权方保留全部追责权利。】',
    'OP : 北京弦娱文化传媒有限公司/武汉星河回响文化传媒有限公司',
    '词（Lyrics）: 雷冬',
    '曲（Compose）: 林溪/金志文',
    '编曲（Arrangement）: DJ阿悦',
    '发行：百纳娱乐',
  ]) {
    assert.equal(check(text), true, '应识别为元数据：' + text.slice(0, 24))
  }
})

test('桌面歌词：正常演唱句不会被误判为元数据', () => {
  const check = sandbox.isLyricMetaLine
  for (const text of ['我愿化身成一道彩虹', '曲终人散', '词不达意', 'OP 也可以是一句歌词']) {
    assert.equal(check(text), false, '不应误判：' + text)
  }
})
