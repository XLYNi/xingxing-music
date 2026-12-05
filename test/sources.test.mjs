/*
 * 音源适配器契约（表驱动）。
 *
 * 目的不是重复 resolve-url 的行为测试，而是保证「注册表里每个源都满足同一份契约」：
 * 有 id/canHandle，能取流、能搜、能取词，且各源的参数形状没有漂移到别的源身上。
 * 新增音源时这张表会自动覆盖到（遍历 listSources），不用再抄一份用例。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AUDIO_CACHE_SOURCES,
  defaultSearchSource,
  getSource,
  listSources,
  sourceOf,
} from '../src/lib/sources/index.js'

/** 记录调用参数的假 API：所有方法都过一遍记录器，覆写也照样记账。 */
function fakeApi(overrides = {}) {
  /** @type {Array<unknown[]>} */
  const calls = []
  /** @type {Record<string, (...args: any[]) => unknown>} */
  const impls = {
    qqPlayUrl: () => ({ ok: true, url: 'https://cdn.test/qq.mp3', quality: 'lossless' }),
    lxPlayUrl: () => ({ ok: true, url: 'https://cdn.test/lx.flac', quality: 'lossless' }),
    qishuiPlayUrl: () => ({ ok: true, url: 'https://cdn.test/qs.mp3', quality: 'high' }),
    neteasePlayUrl: () => ({ ok: true, url: 'https://cdn.test/ne.mp3', quality: 'lossless' }),
    qqSearch: () => ({ ok: true, list: [{ title: 'a' }], hasMore: true }),
    neteaseSearch: () => ({ ok: true, list: [] }),
    qishuiSearch: () => ({ ok: true, list: [] }),
    lxSearch: () => ({ ok: true, list: [] }),
    qqLyric: () => ({ ok: true, lyric: '[00:01.00]qq' }),
    neteaseLyric: () => ({ ok: true, lyric: '[00:01.00]ne' }),
    lxLyric: () => ({ ok: true, lyric: '[00:01.00]lx' }),
    qishuiLyric: () => ({ ok: true, lyric: '[00:01.00]qs' }),
    ...overrides,
  }
  /** @type {Record<string, unknown>} */
  const api = { calls }
  for (const [name, impl] of Object.entries(impls)) {
    api[name] = (...args) => {
      calls.push([name, ...args])
      return impl(...args)
    }
  }
  return api
}

const ctx = { kw: '晴天', page: 2, pageSize: 30, offset: 30, sessionId: 's1', platform: 'wy' }

test('注册表：顺序、严格取源、按曲目兜底', () => {
  assert.deepEqual(
    listSources().map((s) => s.id),
    ['qq', 'netease', 'qishui', 'lx', 'local'],
  )
  for (const source of listSources()) {
    assert.equal(getSource(source.id), source, `${source.id} 能按 id 取回自己`)
    assert.equal(typeof source.canHandle, 'function')
    assert.equal(typeof source.label, 'string')
  }
  // 严格取源：不认识的 id 不静默兜底，交给调用点决定。
  assert.equal(getSource('nope'), undefined)
  assert.equal(getSource(undefined), undefined)
  // 按曲目判定：认不出来的一律当本地（与取流兜底语义一致）。
  assert.equal(sourceOf({ source: 'qq' }).id, 'qq')
  assert.equal(sourceOf({ source: 'lx', platform: 'kw' }).id, 'lx')
  assert.equal(sourceOf({ path: 'C:\\a.flac' }).id, 'local')
  assert.equal(sourceOf({ source: 'we' }).id, 'local')
  assert.equal(sourceOf(null).id, 'local')
  // 每个源只认自己的 source；本地额外接受「无 source 但有 path」。
  for (const source of listSources()) {
    if (source.id === 'local') continue
    assert.equal(source.canHandle({ source: source.id }), true, `${source.id} 认自己`)
    assert.equal(source.canHandle({ source: 'we' }), false)
  }
  // 未知 src 的搜索兜底仍是 QQ。
  assert.equal(defaultSearchSource()?.id, 'qq')
})

test('注册表：超时、重试上限与磁盘缓存声明', () => {
  assert.equal(getSource('lx').timeoutMs, 15000)
  assert.equal(getSource('netease').timeoutMs, 15000)
  assert.equal(getSource('qq').timeoutMs, 10000)
  assert.equal(getSource('qishui').attemptLimit, 7)
  assert.equal(getSource('local').attemptLimit, 2)
  assert.equal(getSource('qq').attemptLimit, 5)
  // 本地文件不进音频缓存；四个在线源都进。
  assert.deepEqual([...AUDIO_CACHE_SOURCES].sort(), ['lx', 'netease', 'qishui', 'qq'])
})

test('取流：每个源交出统一的 { url, quality }', async () => {
  const api = fakeApi()

  const qq = await getSource('qq').resolve({ source: 'qq', mid: 'm1' }, 'lossless', { api, attempt: 0 })
  assert.deepEqual(qq, { url: 'https://cdn.test/qq.mp3', quality: 'lossless' })

  const lx = await getSource('lx').resolve({ source: 'lx', mid: 'm1', platform: 'kw' }, 'high', {
    api,
    attempt: 0,
  })
  assert.deepEqual(lx, { url: 'https://cdn.test/lx.flac', quality: 'lossless' })

  const ne = await getSource('netease').resolve({ source: 'netease', mid: '9' }, 'lossless', {
    api,
    attempt: 0,
  })
  assert.deepEqual(ne, { url: 'https://cdn.test/ne.mp3', quality: 'lossless' })

  const local = await getSource('local').resolve({ source: 'local', path: 'C:\\Music\\a b#1.flac' })
  assert.equal(local.url, 'local-audio:///C%3A%5CMusic%5Ca%20b%231.flac')
  await assert.rejects(() => getSource('local').resolve({ source: 'local' }), /缺少文件路径/)
})

test('取流：源特有策略留在各自适配器', async () => {
  // 汽水只认两档，试听段字段原样透传。
  const qsApi = fakeApi({
    qishuiPlayUrl: (track, quality) => ({
      ok: true,
      url: 'https://cdn.test/qs.mp3',
      quality,
      preview: true,
      clipStartMs: 30000,
    }),
  })
  const qs = await getSource('qishui').resolve({ source: 'qishui', mid: 'q1' }, 'lossless', {
    api: qsApi,
    attempt: 0,
  })
  assert.deepEqual(qs, {
    url: 'https://cdn.test/qs.mp3',
    quality: 'standard',
    clipStartMs: 30000,
    preview: true,
  })

  // 落雪拒绝试听段：即使主进程漏标 preview，也不把试听文件交给播放器。
  const lxPreview = fakeApi({
    lxPlayUrl: () => ({ ok: true, url: 'https://cdn.test/lx.mp3', preview: true }),
  })
  await assert.rejects(
    () => getSource('lx').resolve({ source: 'lx', mid: 'x' }, 'standard', { api: lxPreview, attempt: 0 }),
    /只接受完整音频/,
  )

  // 网易官方无源时用同一 songId 走落雪 WY 兜底。
  const neFallback = fakeApi({
    neteasePlayUrl: () => ({ ok: false, msg: '暂无可播放音源' }),
    lxPlayUrl: (track) => ({ ok: true, url: `https://cdn.test/${track.platform}-${track.mid}.flac` }),
  })
  const ne = await getSource('netease').resolve({ source: 'netease', mid: '42' }, 'lossless', {
    api: neFallback,
    attempt: 0,
  })
  assert.equal(ne.url, 'https://cdn.test/wy-42.flac')
  const lxCall = neFallback.calls.find(([name]) => name === 'lxPlayUrl')
  assert.equal(lxCall[1].platform, 'wy')
  assert.equal(lxCall[2], 'lossless')

  // 兜底也失败时抛官方错误信息。
  const neFail = fakeApi({
    neteasePlayUrl: () => ({ ok: false, msg: '暂无版权' }),
    lxPlayUrl: () => ({ ok: false }),
  })
  await assert.rejects(
    () =>
      getSource('netease').resolve({ source: 'netease', mid: '42' }, 'standard', { api: neFail, attempt: 0 }),
    /暂无版权/,
  )
})

test('单源搜索：每个源按自己的参数形状调用 IPC', async () => {
  const api = fakeApi()
  await getSource('qq').singleSearch(ctx, api)
  await getSource('netease').singleSearch(ctx, api)
  await getSource('qishui').singleSearch(ctx, api)
  await getSource('lx').singleSearch(ctx, api)
  assert.deepEqual(api.calls, [
    ['qqSearch', '晴天', 2, 30, 's1'],
    ['neteaseSearch', '晴天', 30, 30, 's1'],
    ['qishuiSearch', '晴天', 30, 30, 's1'],
    ['lxSearch', '晴天', 'wy', 30, false, 2, 's1'],
  ])
  // 本地没有搜索能力：调用方按「该音源暂不支持搜索」处理。
  assert.equal(getSource('local').singleSearch, undefined)
})

test('全源搜索：官方各一路、落雪展开四平台', async () => {
  const api = fakeApi()
  const plans = listSources()
    .filter((source) => source.globalSearches)
    .flatMap((source) => source.globalSearches(ctx, api))

  assert.deepEqual(
    plans.map((p) => p.label),
    ['QQ 音乐', '网易云', '汽水', '落雪·TX', '落雪·WY', '落雪·KW', '落雪·KG'],
  )
  assert.deepEqual(
    plans.map((p) => p.tag),
    ['qq', 'netease', 'qishui', 'lx', 'lx', 'lx', 'lx'],
  )
  // 分桶：官方按源、落雪按平台（条目自带 platform 时以条目为准）。
  assert.deepEqual(
    plans.map((p) => (p.bucketOf ? p.bucketOf({ platform: 'kg' }) : p.bucket)),
    ['qq', 'netease', 'qishui', 'kg', 'kg', 'kg', 'kg'],
  )
  // 计划里是惰性调用：拿到 plans 时还没发请求。
  assert.equal(api.calls.length, 0)
  await plans[0].call()
  assert.deepEqual(api.calls, [['qqSearch', '晴天', 2, 30, 's1']])
})

test('歌词：每个源交出可等待的取词请求', async () => {
  const api = fakeApi()
  assert.ok(await getSource('qq').lyric({ source: 'qq', mid: 'm1' }, api))
  assert.equal(getSource('qq').lyric({ source: 'qq' }, api), null)
  assert.ok(await getSource('netease').lyric({ source: 'netease', mid: '9' }, api))
  assert.ok(await getSource('qishui').lyric({ source: 'qishui', mid: 'q1' }, api))
  assert.ok(
    await getSource('lx').lyric(
      { source: 'lx', platform: 'wy', mid: 'w1', title: 't', artist: 'a', musicInfo: { mid: 'w1' } },
      api,
    ),
  )
  assert.equal(getSource('local').lyric, undefined)

  const lxLyricCall = api.calls.find(([name]) => name === 'lxLyric')
  assert.deepEqual(lxLyricCall[1], {
    platform: 'wy',
    mid: 'w1',
    title: 't',
    artist: 'a',
    musicInfo: { mid: 'w1' },
  })
  assert.deepEqual(api.calls.find(([name]) => name === 'qishuiLyric')[1], { mid: 'q1' })
})

test('歌词候选：手动换源只认有歌词接口的源', async () => {
  const api = fakeApi()
  const cand = { __source: 'netease', mid: '9', title: 't', artist: 'a' }
  assert.ok(await getSource(cand.__source).candidateLyric(cand, api))
  // 缺 mid 的 QQ 候选拿不到歌词，返回 null 让界面提示「该来源暂无歌词接口」。
  assert.equal(getSource('qq').candidateLyric({ __source: 'qq' }, api), null)
  // 汽水没有手动换源歌词接口。
  assert.equal(getSource('qishui').candidateLyric, undefined)
  // 候选搜索：QQ / 网易 / 落雪参与，汽水与本地不参与。
  assert.deepEqual(
    listSources()
      .filter((source) => source.lyricSearch)
      .map((source) => source.id),
    ['qq', 'netease', 'lx'],
  )
})
