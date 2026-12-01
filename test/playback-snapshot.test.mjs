import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSnapshot, savedTime, snapshotFingerprint } from '../src/lib/playbackSnapshot.js'

const track = (key, extra = {}) => ({
  key: 'local:' + key,
  source: 'local',
  title: '歌-' + key,
  artist: '歌手',
  path: 'C:/music/' + key + '.mp3',
  pinyin: 'ge',
  pinyinInitials: 'g',
  artists: ['歌手'],
  year: 2026,
  trackNo: 1,
  discNo: 1,
  codec: 'mp3',
  ...extra,
})

test('buildSnapshot：裁掉播放恢复不需要的展示字段，保留取流/歌词字段', () => {
  const s = buildSnapshot({
    playlist: [
      track('a'),
      track('b', {
        source: 'lx',
        platform: 'tx',
        mid: 'm1',
        musicInfo: { songmid: 'm1' },
        image: 'http://x/1.jpg',
      }),
    ],
    currentIndex: 0,
    currentTime: 12,
    volume: 0.8,
    muted: false,
    playMode: 'order',
    playbackRate: 1,
    lyricOffset: 0,
    ctx: { list: [], ctxId: '', id: '', random: false, bagKey: '' },
    bag: { key: '', order: [], pos: -1 },
  })

  const a = s.playlist[0]
  assert.equal(a.pinyin, undefined)
  assert.equal(a.pinyinInitials, undefined)
  assert.equal(a.artists, undefined)
  assert.equal(a.year, undefined)
  assert.equal(a.trackNo, undefined)
  assert.equal(a.discNo, undefined)
  assert.equal(a.codec, undefined)
  assert.equal(a.path, 'C:/music/a.mp3')
  assert.equal(a.key, 'local:a')

  const b = s.playlist[1]
  assert.equal(b.source, 'lx')
  assert.equal(b.platform, 'tx')
  assert.equal(b.mid, 'm1')
  assert.deepEqual(b.musicInfo, { songmid: 'm1' })
  assert.equal(b.image, 'http://x/1.jpg')
})

test('buildSnapshot：上下文列表与队列同内容时只存一份', () => {
  const list = [track('a'), track('b')]
  const s = buildSnapshot({
    playlist: list,
    currentIndex: 1,
    currentTime: 0,
    volume: 1,
    muted: false,
    playMode: 'loop',
    playbackRate: 1,
    lyricOffset: 0,
    ctx: { list, ctxId: '', id: '', random: false, bagKey: '' },
    bag: { key: '', order: [], pos: -1 },
  })
  assert.equal(s.playContext.list, undefined)
  assert.equal(s.playContext.ctxId, '')
  assert.equal(snapshotFingerprint(s).includes('~'), true)
})

test('buildSnapshot：上下文列表与队列不同时保留一份裁剪后的副本', () => {
  const list = [track('a'), track('b')]
  const ctx = [track('b'), track('c')]
  const s = buildSnapshot({
    playlist: list,
    currentIndex: 0,
    currentTime: 0,
    volume: 1,
    muted: false,
    playMode: 'order',
    playbackRate: 1,
    lyricOffset: 0,
    ctx: { list: ctx, ctxId: 'ctx-1', id: 'b', random: true, bagKey: 'ctx-1' },
    bag: { key: 'ctx-1', order: [1, 0], pos: 0 },
  })
  assert.equal(s.playContext.list.length, 2)
  assert.equal(s.playContext.list[0].key, 'local:b')
  assert.equal(s.playContext.list[1].key, 'local:c')
  assert.equal(s.playContext.ctxId, 'ctx-1')
  assert.equal(s.playContext.random, true)
})

test('savedTime / buildSnapshot：非有限进度不能进快照', () => {
  assert.equal(savedTime({ src: 'local-audio://x', readyState: 0 }, Infinity), 0)
  assert.equal(savedTime({ src: 'local-audio://x', readyState: 2, currentTime: 12.5 }, 3), 12.5)
  const s = buildSnapshot({
    playlist: [track('a')],
    currentIndex: 0,
    currentTime: Infinity,
    volume: 1,
    muted: false,
    playMode: 'order',
    playbackRate: 1,
    lyricOffset: 0,
    ctx: null,
    bag: { key: '', order: [], pos: -1 },
  })
  assert.equal(s.currentTime, 0)
})
