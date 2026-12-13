import test from 'node:test'
import assert from 'node:assert/strict'
import { parseLrc, toOnlineTrack } from '../src/lib/trackParse.js'
import { trackUid, baseKey, withListKey } from '../src/lib/trackUtils.js'
import { isPreviewClip } from '../src/lib/resolveUrl.js'

test('parseLrc：常见时间标签与一行多标签', () => {
  const lines = parseLrc(
    [
      '[00:01.20]第一句',
      '[00:03]第二句',
      '[00:05:50][00:07.00]重复句',
      '[01:02:03.500]超过一小时',
      '没有时间标签',
    ].join('\n'),
  )
  assert.equal(lines[0].text, '第一句')
  assert.ok(Math.abs(lines[0].time - 1.2) < 1e-9)
  assert.equal(lines[1].time, 3)
  assert.equal(lines.filter((l) => l.text === '重复句').length, 2)
  assert.ok(lines.some((l) => Math.abs(l.time - 3723.5) < 1e-9))
})

test('parseLrc：空输入与纯标签行不产生空歌词', () => {
  assert.deepEqual(parseLrc(''), [])
  assert.deepEqual(parseLrc('[00:01.00]   \n[00:02.00]'), [])
})

test('toOnlineTrack：非对象返回 null，缺 mid 也能生成稳定 key', () => {
  assert.equal(toOnlineTrack(null, 'qq'), null)
  assert.equal(toOnlineTrack('x', 'qq'), null)
  const a = toOnlineTrack({ title: '晴天', artist: '周杰伦' }, 'qq')
  const b = toOnlineTrack({ title: '晴天', artist: '周杰伦' }, 'qq')
  assert.ok(a)
  assert.equal(a.key, b.key)
  assert.match(a.key, /晴天@周杰伦/)
})

test('toOnlineTrack：热度榜合并条目带出其他平台的 alts', () => {
  const track = toOnlineTrack(
    {
      __source: 'lx',
      platform: 'tx',
      mid: 'tx1',
      title: '晴天',
      artist: '周杰伦',
      duration: 269,
      musicInfo: { songmid: 'tx1' },
      heatVariants: {
        tx: { item: { platform: 'tx', mid: 'tx1', title: '晴天', artist: '周杰伦' } },
        wy: {
          item: {
            platform: 'wy',
            mid: 'wy1',
            title: '晴天',
            artist: '周杰伦',
            duration: 269,
            musicInfo: { id: 'wy1' },
          },
        },
        kg: { item: { platform: 'kg', mid: 'kg1', title: '晴天', artist: '周杰伦' } },
      },
    },
    'lx',
  )
  assert.ok(track)
  assert.equal(track.platform, 'tx')
  assert.equal(track.alts.length, 2)
  assert.equal(track.alts[0].platform, 'wy')
  assert.equal(track.alts[0].mid, 'wy1')
  assert.deepEqual(track.alts[0].musicInfo, { id: 'wy1' })
  assert.equal(track.alts[1].platform, 'kg')
})

test('isPreviewClip：汽水试听文件不能再按整首位置跳转', () => {
  // 30/60 秒试听文件：媒体时长比片段起点短
  assert.equal(isPreviewClip({ preview: true, clipStartMs: 166656 }, 60), true)
  assert.equal(isPreviewClip({ preview: false, clipStartMs: 166656 }, 60), true)
  // 整首音频：片段起点落在时长内，应该跳到副歌
  assert.equal(isPreviewClip({ preview: false, clipStartMs: 166656 }, 300), false)
  // 没有片段信息或时长未知时不跳
  assert.equal(isPreviewClip({ preview: false }, 300), false)
  assert.equal(isPreviewClip({ preview: false, clipStartMs: 72000 }, NaN), false)
  // 显式 preview 优先
  assert.equal(isPreviewClip({ preview: true, clipStartMs: 72000 }, 300), true)
})

test('trackUid/baseKey：含竖线的 key 不被截断，列表前缀只剥一层', () => {
  const t = { key: 'local:C:\\music\\a|b.mp3', source: 'local', title: 'A', artist: 'B' }
  const uid = trackUid(t)
  assert.ok(uid.includes('a|b'))
  const wrapped = withListKey([{ key: t.key }], 'ctx1')[0].key
  assert.equal(wrapped, 'ctx1|' + t.key)
  assert.equal(baseKey(wrapped), t.key)
})

test('trackUid：列表 key 带序号时同曲重复也不冲突', () => {
  const t = { key: 'same-id', source: 'qq', title: 'A', artist: 'B' }
  assert.equal(trackUid(t), 'k:same-id')
  assert.notEqual(trackUid(t, 0), trackUid(t, 1))
  assert.equal(trackUid(t, 0), 'k:same-id#0')
})
