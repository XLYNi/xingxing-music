import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  cacheKey,
  createAudioCache,
  normalizeQuality,
  validCacheFileName,
} = require('../electron/store/audio-cache.cjs')

async function makeDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'xx-audio-cache-'))
}

function makeCache(dir, opts = {}) {
  const settings = opts.settings || { cache: { enabled: true, limitGb: 2 } }
  const cached = []
  const cache = createAudioCache({
    dir,
    getSettings: () => settings,
    maxBytes: opts.maxBytes,
    downloadTo: async (url, dest) => {
      if (opts.fail) throw new Error('network down')
      await fs.writeFile(dest, opts.body || 'audio-bytes')
      return {
        finalUrl: url.endsWith('.flac') ? url : 'https://cdn.example/x.mp3',
        contentType: 'audio/mpeg',
      }
    },
    onCached: (file) => cached.push(file),
  })
  return { cache, settings, cached }
}

test('缓存键：平台、曲目与音质共同决定，非法音质回退标准档', async () => {
  const track = { source: 'lx', platform: 'wy', mid: '123', title: '歌', artist: '人' }
  assert.equal(cacheKey(track, 'lossless'), 'lx|wy|123|lossless')
  assert.equal(cacheKey(track, 'nope'), 'lx|wy|123|standard')
  assert.equal(cacheKey({ source: 'local', path: 'D:\\a.mp3', title: '歌' }, 'standard'), null)
  assert.equal(normalizeQuality('qishui', 'lossless'), 'standard')
  assert.equal(validCacheFileName('a'.repeat(32) + '.flac'), true)
  assert.equal(validCacheFileName('../a.mp3'), false)
})

test('写入成功后可命中本地文件，重启后索引仍能恢复', async () => {
  const dir = await makeDir()
  try {
    const { cache, cached } = makeCache(dir)
    const track = { source: 'qq', mid: 'm1', title: '缓存测试', artist: '测试' }
    const out = await cache.put(track, 'high', 'https://cdn.example/a.mp3')
    assert.equal(out.queued, true)
    await cache.whenIdle()

    const hit = await cache.getCached(track, 'high')
    assert.ok(hit)
    assert.match(hit.url, /^local-audio:\/\/\//)
    assert.equal(await fs.readFile(hit.path, 'utf8'), 'audio-bytes')
    assert.equal(cached.length, 1)
    assert.equal(cached[0], hit.path)

    const info = await cache.info()
    assert.equal(info.count, 1)
    assert.equal(info.usedBytes, 11)

    const again = makeCache(dir)
    await again.cache.init()
    const restored = await again.cache.getCached(track, 'high')
    assert.ok(restored)
    assert.equal(restored.path, hit.path)
    await cache.flush()
    await again.cache.flush()
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('缓存列表带曲目元数据，可按单曲删除', async () => {
  const dir = await makeDir()
  try {
    const { cache } = makeCache(dir)
    const track = {
      source: 'lx',
      platform: 'wy',
      mid: 'list-1',
      title: '列表歌',
      artist: '歌手',
      album: '专辑',
    }
    await cache.put(track, 'high', 'https://cdn.example/a.mp3')
    await cache.whenIdle()

    const listed = await cache.list()
    assert.equal(listed.count, 1)
    assert.equal(listed.items.length, 1)
    assert.equal(listed.items[0].title, '列表歌')
    assert.equal(listed.items[0].artist, '歌手')
    assert.equal(listed.items[0].album, '专辑')
    assert.equal(listed.items[0].source, 'lx')
    assert.equal(listed.items[0].platform, 'wy')

    const removed = await cache.remove(listed.items[0].key)
    assert.equal(removed.ok, true)
    assert.equal(removed.removed, 1)
    assert.equal((await cache.info()).count, 0)
    assert.equal((await cache.list()).items.length, 0)
    await cache.flush()
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('自定义目录首次启动会迁移旧默认目录的索引与音频', async () => {
  const source = await makeDir()
  const target = await makeDir()
  try {
    const { cache } = makeCache(source)
    const track = { source: 'qq', mid: 'move-1', title: '迁移歌', artist: '歌手' }
    await cache.put(track, 'standard', 'https://cdn.example/a.mp3')
    await cache.whenIdle()
    await cache.flush()

    const moved = createAudioCache({
      dir: target,
      migrateFrom: source,
      getSettings: () => ({ cache: { enabled: true, limitGb: 2, dir: target } }),
    })
    await moved.init()
    const hit = await moved.getCached(track, 'standard')
    assert.ok(hit)
    assert.equal(hit.path.startsWith(target), true)
    assert.equal(await fs.readFile(hit.path, 'utf8'), 'audio-bytes')
    await assert.rejects(fs.access(path.join(source, 'index.json')))
    await moved.flush()
  } finally {
    await fs.rm(source, { recursive: true, force: true })
    await fs.rm(target, { recursive: true, force: true })
  }
})

test('关闭缓存后不再命中也不接受新写入', async () => {
  const dir = await makeDir()
  try {
    const { cache, settings } = makeCache(dir)
    const track = { source: 'netease', mid: 'n1', title: '关闭', artist: '测试' }
    await cache.put(track, 'exhigh', 'https://cdn.example/a.mp3')
    await cache.whenIdle()
    assert.ok(await cache.getCached(track, 'exhigh'))

    settings.cache.enabled = false
    assert.equal(await cache.getCached(track, 'exhigh'), null)
    const out = await cache.put(track, 'exhigh', 'https://cdn.example/b.mp3')
    assert.equal(out.disabled, true)
    await cache.flush()
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('超过容量按最久未使用淘汰，清理会返回删除数量', async () => {
  const dir = await makeDir()
  try {
    const { cache } = makeCache(dir, { maxBytes: 8, body: '12345' })
    const a = { source: 'qq', mid: 'a', title: 'A', artist: 'x' }
    const b = { source: 'qq', mid: 'b', title: 'B', artist: 'x' }
    await cache.put(a, 'standard', 'https://cdn.example/a.mp3')
    await cache.whenIdle()
    await new Promise((resolve) => setTimeout(resolve, 10))
    await cache.put(b, 'standard', 'https://cdn.example/b.mp3')
    await cache.whenIdle()

    assert.equal(await cache.getCached(a, 'standard'), null)
    assert.ok(await cache.getCached(b, 'standard'))
    assert.equal((await cache.info()).count, 1)
    const cleared = await cache.clear()
    assert.equal(cleared.removed, 1)
    assert.equal((await cache.info()).count, 0)
    await cache.flush()
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('下载失败不会留下半成品，也不影响后续写入', async () => {
  const dir = await makeDir()
  try {
    const { cache } = makeCache(dir, { fail: true })
    const track = { source: 'qq', mid: 'fail', title: '失败', artist: '测试' }
    await cache.put(track, 'standard', 'https://cdn.example/a.mp3')
    await cache.whenIdle()
    assert.equal(await cache.getCached(track, 'standard'), null)
    assert.deepEqual(
      (await fs.readdir(dir)).filter((n) => n.endsWith('.part')),
      [],
    )
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
