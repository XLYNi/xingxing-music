import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isAllowedPlaybackHost,
  isDeadKwStreamUrl,
  isEncryptedKwUrl,
  qualityFromProbe,
} from '../electron/lx/playback.cjs'
import { cleanQuery } from '../electron/lx/query.cjs'
import { configureSourceSettings } from '../electron/lx/source-prefs.cjs'
import { sourceKeys } from '../electron/lx/search.cjs'
import lxsource from '../electron/lxsource.cjs'

test('LX 播放：已知失效的 kwstream 代理与加密容器被识别', () => {
  assert.equal(isDeadKwStreamUrl('http://175.27.166.236:8928/kwstream'), true)
  assert.equal(isDeadKwStreamUrl('https://175.27.166.236:8928/kwstream/abc'), false)
  assert.equal(isDeadKwStreamUrl('https://example.com/kwstream'), false)
  assert.equal(isEncryptedKwUrl('https://cdn.example.com/song.mgg'), true)
  assert.equal(isEncryptedKwUrl('https://cdn.example.com/song.kgm?x=1'), true)
  assert.equal(isEncryptedKwUrl('https://cdn.example.com/song.mp3'), false)
})

test('LX 播放：播放地址主机拒绝私网与非法 IP，放行公网 CDN', () => {
  assert.equal(isAllowedPlaybackHost('127.0.0.1'), false)
  assert.equal(isAllowedPlaybackHost('10.0.0.8'), false)
  assert.equal(isAllowedPlaybackHost('localhost'), false)
  assert.equal(isAllowedPlaybackHost('0x7f000001'), false)
  assert.equal(isAllowedPlaybackHost('music.126.net'), true)
  assert.equal(isAllowedPlaybackHost('111.202.98.10'), true)
})

test('LX 播放：真实头部映射到 UI 三档', () => {
  assert.equal(qualityFromProbe({ format: 'flac', bitrate: 0 }), 'lossless')
  assert.equal(qualityFromProbe({ format: 'mp3', bitrate: 1100 }), 'lossless')
  assert.equal(qualityFromProbe({ format: 'mp3', bitrate: 320 }), 'high')
  assert.equal(qualityFromProbe({ format: 'mp3', bitrate: 128 }), 'standard')
  assert.equal(qualityFromProbe({ format: 'mp4', bitrate: 256 }), 'standard')
})

test('搜索词清洗：去括号补充与 HTML 空格，歌手在前', () => {
  assert.equal(cleanQuery('七里香 (Live)', '周杰伦'), '周杰伦 七里香')
  assert.equal(cleanQuery('A&nbsp;B（伴奏）', ''), 'A B')
  assert.equal(cleanQuery('', '林俊杰'), '林俊杰')
})

test('音源偏好注入后，搜索平台按启用顺序收敛', () => {
  configureSourceSettings(() => ({
    enabled: { tx: true, wy: false, kw: true, kg: true },
    order: ['kg', 'tx', 'wy', 'kw'],
  }))
  assert.deepEqual(sourceKeys(''), ['kg', 'tx', 'kw'])
  assert.deepEqual(sourceKeys('wy'), [])
  assert.deepEqual(sourceKeys('tx'), ['tx'])
  configureSourceSettings(null)
})

test('lxsource 对外导出保持原形状', () => {
  for (const name of [
    'register',
    'search',
    'searchAll',
    'getPlayUrl',
    'getLyric',
    'getEngine',
    'getToplist',
    'warmup',
    'resetEngine',
  ]) {
    assert.equal(typeof lxsource[name], 'function', `${name} 应为函数`)
  }
})

test('lxsource IPC 注册完整；关闭的平台直接短路，不触发上游', async () => {
  const handlers = new Map()
  lxsource.register(
    { handle: (channel, fn) => handlers.set(channel, fn) },
    { getSourceSettings: () => ({ enabled: { tx: true, wy: false, kw: false, kg: true } }) },
  )
  for (const channel of [
    'lx-search',
    'lx-playurl',
    'lx-lyric',
    'lx-toplist',
    'lx-check-updates',
    'lx-custom-engines-list',
    'lx-custom-engine-import',
    'lx-custom-engine-set-enabled',
    'lx-custom-engine-remove',
  ]) {
    assert.equal(typeof handlers.get(channel), 'function', `${channel} 应已注册`)
  }
  assert.equal(handlers.has('lx-apply-update'), false, '只检查模式不应注册自动替换 IPC')

  const searches = await handlers.get('lx-search')(null, { keyword: '晴天', platform: 'wy' })
  assert.deepEqual(searches, { ok: true, list: [], platforms: [] })

  const peek = await handlers.get('lx-toplist')(null, { group: 'kw-peek' })
  assert.deepEqual(peek, { ok: false, boards: [], cached: false, filtered: true })
  configureSourceSettings(null)
})
