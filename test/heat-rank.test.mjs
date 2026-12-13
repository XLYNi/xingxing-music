import test from 'node:test'
import assert from 'node:assert/strict'
import { heatRank, pickHeatTracks } from '../src/lib/trackUtils.js'

/** 造一首最小可聚合的搜索条目 */
function item(platform, mid, title, artist, duration = 200) {
  return { platform, mid, title, artist, duration }
}

/** 造一次单平台、单热词的搜索结果 */
function result(list) {
  return { ok: true, list }
}

/** 把目标条目放到指定名次，其余位置用不参与竞争的同平台占位曲填满 */
function rankResult(platform, rank, entry, prefix) {
  const list = Array.from({ length: rank }, (_, i) =>
    item(platform, `${prefix}-${i}`, `${prefix}-${i}`, '垫底歌手', 200),
  )
  list[rank - 1] = entry
  return result(list)
}

test('heatRank：同曲跨平台合并成一条，分数累加', () => {
  const ranked = heatRank([
    result([item('tx', 'tx1', '晴天', '周杰伦', 269)]),
    result([item('wy', 'wy1', '晴天', '周杰伦', 269)]),
  ])
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].title, '晴天')
  assert.equal(ranked[0].heatScore, 2)
  assert.deepEqual(Object.keys(ranked[0].heatVariants).sort(), ['tx', 'wy'])
})

test('heatRank：同一次结果里的翻页重叠只计一次分', () => {
  const row = item('tx', 'tx1', '晴天', '周杰伦', 269)
  const ranked = heatRank([result([row, { ...row }])])
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].heatScore, 1)
})

test('heatRank：录音室版与 Live 版不合并', () => {
  const ranked = heatRank([
    result([item('tx', 'tx1', '晴天', '周杰伦', 269)]),
    result([item('wy', 'wy1', '晴天 (Live)', '周杰伦', 269)]),
  ])
  assert.equal(ranked.length, 2)
})

test('heatRank：时长相差超过 3 秒视为不同版本', () => {
  const ranked = heatRank([
    result([item('tx', 'tx1', '晴天', '周杰伦', 200)]),
    result([item('wy', 'wy1', '晴天', '周杰伦', 260)]),
  ])
  assert.equal(ranked.length, 2)
})

test('heatRank：一侧缺时长时仍按同曲合并', () => {
  const ranked = heatRank([
    result([item('tx', 'tx1', '晴天', '周杰伦', 0)]),
    result([item('wy', 'wy1', '晴天', '周杰伦', 260)]),
  ])
  assert.equal(ranked.length, 1)
})

test('heatRank：合作歌手顺序不同仍视为同曲', () => {
  const ranked = heatRank([
    result([item('tx', 'tx1', '千里之外', '周杰伦/费玉清', 260)]),
    result([item('wy', 'wy1', '千里之外', '费玉清 / 周杰伦', 260)]),
  ])
  assert.equal(ranked.length, 1)
})

test('heatRank：不同歌手同名歌曲不合并', () => {
  const ranked = heatRank([
    result([item('tx', 'tx1', '晴天', '周杰伦', 269)]),
    result([item('wy', 'wy1', '晴天', '蔡徐坤', 269)]),
  ])
  assert.equal(ranked.length, 2)
})

test('pickHeatTracks：平台内按该平台分数重排，而不是沿用总榜名次', () => {
  // tx：A 第 1、B 第 20；wy：A 第 50、B 第 1。
  // 总榜 B 更高，但单看 tx 应 A 在前，单看 wy 应 B 在前。
  const ranked = heatRank([
    rankResult('tx', 1, item('tx', 'tx-a', 'A', '歌手', 200), 'tx-a'),
    rankResult('tx', 20, item('tx', 'tx-b', 'B', '歌手', 200), 'tx-b'),
    rankResult('wy', 1, item('wy', 'wy-b', 'B', '歌手', 200), 'wy-b'),
    rankResult('wy', 50, item('wy', 'wy-a', 'A', '歌手', 200), 'wy-a'),
  ])
  assert.equal(ranked[0].title, 'B')
  assert.equal(pickHeatTracks(ranked, 'tx')[0].title, 'A')
  assert.equal(pickHeatTracks(ranked, 'wy')[0].title, 'B')
  assert.equal(pickHeatTracks(ranked, '').length, ranked.length)
  // 切平台后仍要带着整首的同曲变体，播放回退才有其他平台可用。
  assert.ok(pickHeatTracks(ranked, 'tx')[0].heatVariants)
})
