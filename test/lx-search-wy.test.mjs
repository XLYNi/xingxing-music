/*
 * 网易（落雪·WY）搜索通道的回归测试。
 *
 * 背景：`/api/search/get/web` 会被网易单独回 `405 操作频繁`，HTTP 仍是 200 但 body 里
 * 没有 `result.songs`，于是整列静默变成空数组，界面只能提示「暂无结果」。这里锁住三件事：
 * 主通道不可用时能切到备用入口、两套字段都能归一、全部不可用时要抛错而不是返回空。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchWySongs, normalizeWySong, searchPlatform } from '../electron/lx/search.cjs'

test('WY 归一：cloudsearch 的 ar/al/dt 与 http 封面', () => {
  const track = normalizeWySong({
    id: 186016,
    name: '晴天',
    ar: [{ name: '周杰伦' }],
    al: { name: '叶惠美', picUrl: 'http://p1.music.126.net/cover.jpg' },
    dt: 269000,
  })
  assert.equal(track.mid, '186016')
  assert.equal(track.title, '晴天')
  assert.equal(track.artist, '周杰伦')
  assert.equal(track.album, '叶惠美')
  assert.equal(track.duration, 269)
  assert.equal(track.image, 'https://p1.music.126.net/cover.jpg')
  assert.equal(track.platform, 'wy')
  assert.equal(track.musicInfo.id, '186016')
})

test('WY 归一：旧接口的 artists/album/duration 同样可用', () => {
  const track = normalizeWySong({
    id: '31321',
    name: '旧字段',
    artists: [{ name: 'A' }, { name: 'B' }],
    album: { name: '专辑', blurPicUrl: 'http://p2.music.126.net/b.jpg' },
    duration: 199500,
  })
  assert.equal(track.artist, 'A / B')
  assert.equal(track.album, '专辑')
  // 毫秒统一换算成秒，不能因为换通道就出现 1000 倍时长
  assert.equal(track.duration, 200)
  assert.equal(track.image, 'https://p2.music.126.net/b.jpg')
})

test('WY 归一：字段全缺时不抛错，产出空壳而不是 undefined', () => {
  const track = normalizeWySong({})
  assert.equal(track.mid, '')
  assert.equal(track.title, '')
  assert.equal(track.artist, '')
  assert.equal(track.album, '')
  assert.equal(track.duration, 0)
  assert.equal(track.image, '')
})

test('WY 通道：cloudsearch 回 405 时切到 search/get', async () => {
  const calls = []
  const fake = async (url) => {
    calls.push(url)
    if (url.includes('cloudsearch')) return { body: { code: 405, msg: '操作频繁，请稍候再试' } }
    return { body: { code: 200, result: { songs: [{ id: 1, name: '备用通道', ar: [], al: {}, dt: 1000 }] } } }
  }
  const songs = await fetchWySongs('晴天', 1, 20, null, fake)
  assert.equal(songs.length, 1)
  assert.equal(songs[0].name, '备用通道')
  assert.equal(calls.length, 2)
  assert.match(calls[0], /cloudsearch\/pc/)
  assert.match(calls[1], /api\/search\/get\?/)
})

test('WY 通道：两条入口都被限流时抛错，不能伪装成「没有结果」', async () => {
  const fake = async () => ({ body: { code: 405, msg: '操作频繁' } })
  await assert.rejects(() => fetchWySongs('晴天', 1, 20, null, fake), /网易搜索不可用（405/)
})

test('WY 通道：取消搜索原样抛出，不触发换通道', async () => {
  let calls = 0
  const fake = async () => {
    calls += 1
    const err = new Error('用户取消')
    err.name = 'AbortError'
    throw err
  }
  await assert.rejects(() => fetchWySongs('晴天', 1, 20, null, fake), /用户取消/)
  assert.equal(calls, 1)
})

test('WY 分页：offset 按页宽换算，limit 用平台单页上限', async () => {
  const seen = []
  const fake = async (url) => {
    seen.push(url)
    return { body: { code: 200, result: { songs: [] } } }
  }
  await fetchWySongs('周杰伦', 3, 50, null, fake)
  assert.ok(seen[0].includes('offset=100&limit=50'), seen[0])
  assert.ok(seen[0].startsWith('https://music.163.com/api/cloudsearch/pc?'))
})

test('searchPlatform：未知平台返回空数组，不抛错', async () => {
  assert.deepEqual(await searchPlatform('晴天', 'unknown', 20), [])
})
