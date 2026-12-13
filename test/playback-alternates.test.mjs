import test from 'node:test'
import assert from 'node:assert/strict'
import { alternateTracks } from '../src/lib/playbackAlternates.js'
import { heatRank, pickHeatTracks } from '../src/lib/trackUtils.js'
import { toOnlineTrack } from '../src/lib/trackParse.js'

test('alternateTracks：只保留其他平台，并摘掉递归的 alts', () => {
  const track = {
    key: 'lx:tx:tx1',
    source: 'lx',
    platform: 'tx',
    mid: 'tx1',
    title: '晴天',
    artist: '周杰伦',
    duration: 269,
    musicInfo: { songmid: 'tx1' },
    alts: [
      { platform: 'tx', mid: 'tx1' },
      { platform: 'wy', mid: 'wy1', musicInfo: { id: 'wy1' } },
      { platform: 'kg', mid: 'kg1' },
      null,
    ],
  }
  const alts = alternateTracks(track)
  assert.equal(alts.length, 2)
  assert.equal(alts[0].platform, 'wy')
  assert.equal(alts[0].key, 'lx:wy:wy1')
  assert.equal(alts[0].title, '晴天')
  assert.equal(alts[0].duration, 269)
  assert.deepEqual(alts[0].musicInfo, { id: 'wy1' })
  assert.equal('alts' in alts[0], false, '候选不能把整组 alts 再带进 IPC')
  assert.equal(alts[1].platform, 'kg')
})

test('alternateTracks：非落雪曲目与空候选返回空数组', () => {
  assert.deepEqual(alternateTracks({ key: 'qq|a', source: 'qq' }), [])
  assert.deepEqual(alternateTracks({ key: 'lx:tx:1', source: 'lx', alts: [] }), [])
  assert.deepEqual(alternateTracks(null), [])
})

test('热度榜 -> 平台榜 -> toOnlineTrack 全链路保留其他平台候选', () => {
  const row = (platform, mid, image) => ({
    platform,
    mid,
    title: '晴天',
    artist: '周杰伦',
    duration: 269,
    musicInfo: { id: mid, image },
  })
  const ranked = heatRank([
    { ok: true, list: [row('tx', 'tx1', 'tx.jpg')] },
    { ok: true, list: [row('wy', 'wy1', 'wy.jpg'), row('kg', 'kg1', 'kg.jpg')] },
  ])
  const selected = pickHeatTracks(ranked, 'tx')[0]
  const track = toOnlineTrack(selected, 'lx')
  assert.ok(track)
  assert.equal(track.platform, 'tx')
  assert.deepEqual(
    track.alts.map((alt) => alt.platform),
    ['wy', 'kg'],
  )
  assert.equal(track.alts[0].mid, 'wy1')
  assert.equal(alternateTracks(track)[0].platform, 'wy')
})
