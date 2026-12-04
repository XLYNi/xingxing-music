import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  canCacheTrack,
  cacheResolvedAudio,
  invalidateResolvedUrl,
  resolveUrl,
} from '../src/lib/resolveUrl.js'

/** @param {Record<string, any>} overrides */
function setApi(overrides = {}) {
  const api = {
    openAudioFiles: () => [],
    getCachedAudio: async () => ({ ok: false }),
    qqPlayUrl: async () => ({ ok: true, url: 'https://cdn.test/qq.mp3', quality: 'lossless' }),
    lxPlayUrl: async () => ({ ok: true, url: 'https://cdn.test/lx.flac', quality: 'lossless' }),
    qishuiPlayUrl: async () => ({ ok: true, url: 'https://cdn.test/qishui.mp3', quality: 'high' }),
    neteasePlayUrl: async () => ({ ok: true, url: 'https://cdn.test/ne.mp3', quality: 'lossless' }),
    putAudioCache: async () => ({ ok: true }),
    invalidateCachedAudio: async () => ({ ok: true }),
    ...overrides,
  }
  globalThis.window = { electronAPI: api }
  return api
}

afterEach(() => {
  delete globalThis.window
})

test('resolveUrl：本地路径整段编码，缺路径明确拒绝', async () => {
  setApi()
  const local = await resolveUrl({ source: 'local', path: 'C:\\Music\\a b#1.flac' })
  assert.equal(local.url, 'local-audio:///C%3A%5CMusic%5Ca%20b%231.flac')
  await assert.rejects(() => resolveUrl({ source: 'local' }), /缺少文件路径/)
})

test('resolveUrl：QQ 按档位降级，试听/重试不命中磁盘缓存', async () => {
  const calls = []
  setApi({
    qqPlayUrl: async (mid, quality) => {
      calls.push([mid, quality])
      return { ok: true, url: `https://cdn.test/${mid}-${quality}.mp3`, quality }
    },
  })
  const track = { source: 'qq', mid: 'm1', title: 'a', artist: 'b' }
  const first = await resolveUrl(track, { qq: 'lossless' }, 0)
  assert.equal(first.quality, 'lossless')
  const second = await resolveUrl(track, { qq: 'lossless' }, 1)
  assert.equal(second.quality, 'high')
  const third = await resolveUrl(track, { qq: 'lossless' }, 2)
  assert.equal(third.quality, 'standard')
  assert.deepEqual(calls, [
    ['m1', 'lossless'],
    ['m1', 'high'],
    ['m1', 'standard'],
  ])
  setApi({ qqPlayUrl: async () => ({ ok: false, msg: '该歌曲无版权' }) })
  await assert.rejects(() => resolveUrl({ source: 'qq', mid: 'm2' }, { qq: 'lossless' }, 0), /该歌曲无版权/)
})

test('resolveUrl：磁盘缓存命中时不再打音源接口', async () => {
  const qq = []
  setApi({
    getCachedAudio: async () => ({ ok: true, url: 'local-audio:///cache.flac', quality: 'high' }),
    qqPlayUrl: async () => {
      qq.push(1)
      return { ok: true, url: 'https://cdn.test/live.mp3' }
    },
  })
  const hit = await resolveUrl({ source: 'qq', mid: 'cached', title: 'a', artist: 'b' })
  assert.equal(hit.cached, true)
  assert.equal(hit.url, 'local-audio:///cache.flac')
  assert.equal(qq.length, 0)
})

test('resolveUrl：落雪只接受完整音频，汽水保留试听标记', async () => {
  setApi({
    lxPlayUrl: async () => ({ ok: true, preview: true, url: 'https://cdn.test/clip.mp3' }),
  })
  await assert.rejects(
    () => resolveUrl({ source: 'lx', platform: 'wy', mid: 'x' }, { lx: 'lossless' }),
    /落雪聚合只接受完整音频/,
  )
  setApi({
    qishuiPlayUrl: async () => ({
      ok: true,
      url: 'https://cdn.test/qishui-clip.mp3',
      quality: 'high',
      clipStartMs: 30000,
      preview: true,
    }),
  })
  const qishui = await resolveUrl(
    { source: 'qishui', mid: 'q1', title: 'a', artist: 'b' },
    { qishui: 'high' },
  )
  assert.equal(qishui.preview, true)
  assert.equal(qishui.clipStartMs, 30000)
  assert.equal(qishui.quality, 'high')
})

test('resolveUrl：网易官方失败时用同 songId 的落雪兜底，不跨平台猜歌', async () => {
  let fallback = null
  setApi({
    neteasePlayUrl: async () => {
      throw new Error('暂无可播放音源')
    },
    lxPlayUrl: async (track, quality) => {
      fallback = { track, quality }
      return { ok: true, url: 'https://cdn.test/wy-fallback.flac', quality: 'standard' }
    },
  })
  const res = await resolveUrl(
    { source: 'netease', mid: 'wy1', title: 'a', artist: 'b', duration: 200 },
    { netease: 'lossless' },
  )
  assert.equal(res.url, 'https://cdn.test/wy-fallback.flac')
  assert.equal(fallback.track.source, 'lx')
  assert.equal(fallback.track.platform, 'wy')
  assert.equal(fallback.track.mid, 'wy1')
  assert.equal(fallback.quality, 'lossless')
})

test('resolveUrl：没有 Electron API 时直接拒绝', async () => {
  globalThis.window = {}
  await assert.rejects(() => resolveUrl({ source: 'local', path: 'C:\\a.flac' }), /请在桌面应用中使用/)
})

test('canCacheTrack / cacheResolvedAudio / invalidateResolvedUrl：缓存边界', async () => {
  const put = []
  const invalidated = []
  setApi({
    putAudioCache: async (...args) => {
      put.push(args)
      return { ok: true }
    },
    invalidateCachedAudio: async (track) => {
      invalidated.push(track)
      return { ok: true }
    },
  })
  assert.equal(canCacheTrack({ source: 'qq', mid: 'm' }), true)
  assert.equal(canCacheTrack({ source: 'qq', mid: 'm', path: 'C:\\a.flac' }), false)
  assert.equal(canCacheTrack({ source: 'local', path: 'C:\\a.flac' }), false)
  assert.equal(canCacheTrack({ source: 'qq', title: 'a', artist: 'b' }), true)
  assert.equal(canCacheTrack({ source: 'qq' }), false)

  const track = { source: 'qq', mid: 'm', title: 'a', artist: 'b' }
  cacheResolvedAudio(track, 'high', 'https://cdn.test/a.mp3')
  cacheResolvedAudio(track, undefined, 'https://cdn.test/a.mp3', { preview: true })
  cacheResolvedAudio(track, undefined, 'https://cdn.test/a.mp3', { clipStartMs: 1000 })
  cacheResolvedAudio(track, undefined, 'local-audio:///a.mp3')
  await Promise.resolve()
  assert.equal(put.length, 1)
  assert.equal(put[0][2], 'https://cdn.test/a.mp3')

  invalidateResolvedUrl(track)
  invalidateResolvedUrl(null)
  await Promise.resolve()
  assert.equal(invalidated.length, 1)
})
