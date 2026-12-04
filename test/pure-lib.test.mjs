import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PLAYLIST_ID,
  MAX_PLAYLISTS,
  MAX_PLAYLIST_TRACKS,
  cleanCover,
  isCanonicalPlaylist,
  isPlaylistShape,
  mergeDefaultPlaylist,
  normalizePlaylist,
  totalTrackCount,
  withDefaultPlaylist,
} from '../src/lib/playlists.js'
import { normalizeFeedResult } from '../src/lib/discoverFeeds.js'
import { addHistoryEntry, MAX_SEARCH_HISTORY } from '../src/lib/searchHistory.js'
import { clampLyricOffset, LYRIC_OFFSET_LIMIT, stepLyricOffset } from '../src/lib/lyricsOffset.js'
import { qishuiLikedSub, sourceHomeScroller, totalOf } from '../src/lib/sourcePageUtils.js'
import { withTimeout } from '../src/lib/withTimeout.js'
import {
  HEARTBEAT_SCENES,
  QISHUI_FEED_SCENES,
  QISHUI_SCENE_SCENES,
  RADAR_NETEASE_SCENES,
  RADIO_SCENES,
  RECOMMEND_SCENES,
  ROAMING_SCENES,
  SHUFFLE_LIST_IDS,
} from '../src/lib/scenes.js'
import { playlistExportPayload } from '../src/lib/playlistFiles.js'

const track = (key, extra = {}) => ({ key, title: key, artist: 'artist', ...extra })

test('playlists：默认歌单补齐、规范化与旧数据兜底', () => {
  const canonical = [
    {
      id: DEFAULT_PLAYLIST_ID,
      name: '我的喜欢',
      tracks: [track('a')],
      createdAt: 0,
      isDefault: true,
    },
    { id: 'p1', name: '通勤', tracks: [track('b')], isDefault: false },
  ]
  assert.equal(withDefaultPlaylist(canonical), canonical)
  assert.equal(withDefaultPlaylist(null)[0].id, DEFAULT_PLAYLIST_ID)
  assert.equal(withDefaultPlaylist(undefined)[0].name, '我的喜欢')
  assert.equal(withDefaultPlaylist([]).length, 1)
  assert.equal(isPlaylistShape({ id: 'x', tracks: [] }), true)
  assert.equal(isPlaylistShape({ id: '', tracks: [] }), false)
  assert.equal(isPlaylistShape({ id: 'x' }), false)
  assert.equal(isPlaylistShape(null), false)
  assert.equal(canonical.every(isCanonicalPlaylist), true)
  assert.equal(isCanonicalPlaylist({ ...canonical[1], isDefault: true }), false)
  assert.equal(normalizePlaylist({ id: 'p', name: '  ', cover: 'javascript:alert(1)', tracks: [] }).cover, '')
  assert.equal(cleanCover('data:image/png;base64,abc').startsWith('data:image/'), true)
  assert.equal(cleanCover('https://example.com/a.jpg'), 'https://example.com/a.jpg')
  assert.equal(cleanCover('x'.repeat(2 * 1024 * 1024)), '')
  assert.equal(totalTrackCount([{ tracks: [1, 2] }, { tracks: [3] }, null]), 3)
  assert.equal(totalTrackCount(null), 0)
})

test('playlists：损坏歌单会丢弃无效曲目、默认歌单回到首位', () => {
  const legacy = [
    { id: 'p1', name: '旧歌单', tracks: [], isDefault: false },
    {
      id: DEFAULT_PLAYLIST_ID,
      name: '被改名',
      tracks: [{ key: 'a' }, null, { title: 'no key' }],
      isDefault: false,
    },
  ]
  const out = withDefaultPlaylist(legacy)
  assert.equal(out[0].id, DEFAULT_PLAYLIST_ID)
  assert.equal(out[0].name, '我的喜欢')
  assert.equal(out[0].isDefault, true)
  assert.equal(out[0].tracks.length, 1)
  assert.equal(out[1].id, 'p1')
  assert.equal(out[1].isDefault, false)
})

test('playlists：启动期默认歌单按 baseKey 做安全并集', () => {
  const disk = { id: DEFAULT_PLAYLIST_ID, tracks: [track('|a'), track('|b')] }
  const pending = {
    id: DEFAULT_PLAYLIST_ID,
    tracks: [track('|b'), track('|c'), null, { title: 'no key' }],
  }
  const merged = mergeDefaultPlaylist(disk, pending)
  assert.deepEqual(
    merged.tracks.map((t) => t.key),
    ['|a', '|b', '|c'],
  )
  assert.equal(merged.name, '我的喜欢')
  assert.equal(merged.isDefault, true)
  assert.equal(mergeDefaultPlaylist(null, null).tracks.length, 0)
  assert.equal(mergeDefaultPlaylist(disk, { tracks: 'not-array' }).tracks.length, 2)
  assert.equal(MAX_PLAYLISTS > 0 && MAX_PLAYLIST_TRACKS > 0, true)
})

test('discoverFeeds：成功空列表不伪装成空态，缺 key 的曲目补 key', () => {
  assert.deepEqual(normalizeFeedResult(null), { ok: false, msg: '加载失败', list: [] })
  assert.equal(normalizeFeedResult({ ok: false, msg: 'no' }).msg, 'no')
  const noList = normalizeFeedResult({ ok: true, msg: '' })
  assert.equal(noList.ok, false)
  assert.equal(noList.msg, '接口返回格式异常')
  const mixed = normalizeFeedResult({
    ok: true,
    list: [
      null,
      'x',
      { mid: 'm1', title: 'a' },
      { id: 2, title: 'b' },
      { key: 'k', title: 'c' },
      { title: 'no id' },
    ],
  })
  assert.equal(mixed.ok, true)
  assert.deepEqual(
    mixed.list.map((t) => t.key),
    ['m1', '2', 'k'],
  )
})

test('discoverCache：只缓存公开内容流、裁剪 20 首并忽略损坏版本', async () => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }
  const { loadDiscoverCache, saveDiscoverCache } = await import('../src/lib/discoverCache.js')
  assert.equal(loadDiscoverCache(), null)
  store.set('xx-discover-cache-v1', '{bad json')
  assert.equal(loadDiscoverCache(), null)
  store.set('xx-discover-cache-v1', JSON.stringify({ v: 2, feeds: {} }))
  assert.equal(loadDiscoverCache(), null)
  const feeds = {
    'discover-rec': { ok: true, name: '推荐', list: Array.from({ length: 25 }, (_, i) => track(`t${i}`)) },
    favorite: { ok: true, list: [track('secret')] },
    empty: { ok: true, list: [] },
  }
  saveDiscoverCache(feeds)
  await new Promise((resolve) => setTimeout(resolve, 450))
  const cached = loadDiscoverCache()
  assert.equal(cached['discover-rec'].list.length, 20)
  assert.equal(cached['discover-rec'].cached, true)
  assert.equal('favorite' in cached, false)
  assert.equal('empty' in cached, false)
  saveDiscoverCache({ favorite: feeds.favorite })
  await new Promise((resolve) => setTimeout(resolve, 450))
  assert.equal(store.has('xx-discover-cache-v1'), false)
  delete globalThis.localStorage
})

test('searchHistory：最新在前、去重、最多 12 条', () => {
  assert.deepEqual(addHistoryEntry(['a', 'b'], 'a'), ['a', 'b'])
  assert.deepEqual(addHistoryEntry(['a', 'b'], 'c'), ['c', 'a', 'b'])
  const long = Array.from({ length: 20 }, (_, i) => `k${i}`)
  const capped = addHistoryEntry(long, 'new')
  assert.equal(capped.length, MAX_SEARCH_HISTORY)
  assert.equal(capped[0], 'new')
  assert.equal(new Set(capped).size, capped.length)
})

test('lyricsOffset：唯一单位、±30 秒上限与 0.1 秒步进', () => {
  assert.equal(LYRIC_OFFSET_LIMIT, 30)
  assert.equal(clampLyricOffset(NaN), 0)
  assert.equal(clampLyricOffset(Infinity), 0)
  assert.equal(clampLyricOffset(31), 30)
  assert.equal(clampLyricOffset(-31), -30)
  assert.equal(clampLyricOffset(12.34), 12.3)
  assert.equal(stepLyricOffset(12.3, 0.5), 12.8)
  assert.equal(stepLyricOffset('bad', '0.6'), 0.6)
  assert.equal(stepLyricOffset(30, 1), 30)
  assert.equal(stepLyricOffset(-30, -1), -30)
})

test('sourcePageUtils：总数展示与汽水红心被截断时的文案', () => {
  assert.equal(totalOf({ total: 12 }), 12)
  assert.equal(totalOf({ total: 'x' }), '—')
  assert.equal(totalOf(null), '—')
  assert.equal(qishuiLikedSub({ total: 4, expected: 120 }), '共 120 首 · 当前可播 4 首')
  assert.equal(qishuiLikedSub({ total: 4, expected: 4 }), '共 4 首 · 汽水红心歌单')
  assert.equal(qishuiLikedSub(null), '共 — 首 · 汽水红心歌单')
  assert.equal(typeof sourceHomeScroller, 'function')
})

test('withTimeout：超时给可读错误，底层拒绝原因不被吞', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 20), 'ok')
  await assert.rejects(() => withTimeout(Promise.reject(new Error('boom')), 20), /boom/)
  await assert.rejects(() => withTimeout(new Promise(() => {}), 5, '自定义超时'), /自定义超时/)
  await assert.rejects(() => withTimeout(new Promise(() => {}), 5), /获取播放地址超时/)
})

test('scenes：每张场景卡都有独立洗牌上下文且文案不重复', () => {
  const all = [
    RECOMMEND_SCENES,
    RADIO_SCENES,
    HEARTBEAT_SCENES,
    ROAMING_SCENES,
    RADAR_NETEASE_SCENES,
    QISHUI_FEED_SCENES,
    QISHUI_SCENE_SCENES,
  ]
  assert.equal(SHUFFLE_LIST_IDS.length, all.length)
  assert.equal(new Set(SHUFFLE_LIST_IDS).size, all.length)
  for (const scenes of all) {
    assert.ok(scenes.length >= 4)
    assert.equal(new Set(scenes.map((s) => s.title)).size, scenes.length)
    for (const s of scenes) assert.ok(s.title && s.desc)
  }
})

test('playlistFiles：导出负载固定版本并保留封面与曲目', () => {
  const payload = playlistExportPayload({ name: '通勤', cover: 'https://x/y.jpg', tracks: [{ key: 'a' }] })
  assert.equal(payload.version, 1)
  assert.equal(payload.name, '通勤')
  assert.equal(payload.cover, 'https://x/y.jpg')
  assert.deepEqual(payload.tracks, [{ key: 'a' }])
  assert.match(payload.exportedAt, /^\d{4}-\d{2}-\d{2}T/)
})
