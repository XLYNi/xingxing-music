/*
 * 落雪取流调优的回归点：
 * 1. 时长估算的单位归一（网易 br 是 bps，音频头是 kbps），错了会把整曲当试听；
 * 2. QQ → 酷狗同曲兜底的匹配闸门（歌名/歌手/时长），防止播成伴奏或 live；
 * 3. 酷我官方降档接收（请求 320k 只给 128k 时按实际档位播，脏码率仍拒绝）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { durationFromSizeBytes, isPreviewDuration } = require('../electron/lx/audio-integrity.cjs')
const { pickKugouMatch } = require('../electron/lx/kugou.cjs')
const { kuwoActualQuality } = require('../electron/lx/kuwo.cjs')

// 真实样例：网易 exhigh，8,716,769 字节、br=256003 bps，曲目 271 秒。
const NETEASE_SIZE = 8716769
const NETEASE_BPS = 256003
const NETEASE_SECONDS = 271

test('时长估算：bps 与 kbps 两种比特率单位结果一致', () => {
  const fromBps = durationFromSizeBytes(NETEASE_SIZE, NETEASE_BPS)
  const fromKbps = durationFromSizeBytes(NETEASE_SIZE, 256)
  assert.ok(Math.abs(fromBps - 272.4) < 1, `bps 口径应约 272 秒，实际 ${fromBps}`)
  assert.ok(Math.abs(fromBps - fromKbps) < 1, `两种单位应一致：${fromBps} vs ${fromKbps}`)
})

test('时长估算：缺字段返回 0，不抛错', () => {
  assert.equal(durationFromSizeBytes(0, NETEASE_BPS), 0)
  assert.equal(durationFromSizeBytes(NETEASE_SIZE, 0), 0)
  assert.equal(durationFromSizeBytes(undefined, undefined), 0)
})

test('回归：网易整曲不再被误判成试听', () => {
  const seconds = durationFromSizeBytes(NETEASE_SIZE, NETEASE_BPS)
  // 修复前这里按 (size*8)/(br*1000) 算出 0.27 秒，isPreviewDuration 返回 true，
  // 整曲被丢弃后只能去等 CCNET 的 10 秒。
  assert.equal(isPreviewDuration(seconds, NETEASE_SECONDS), false)
  // 真正的 30 秒试听仍要被拦住。
  assert.equal(isPreviewDuration(30, NETEASE_SECONDS), true)
})

const TX_TRACK = { title: '晴天', artist: '周杰伦', duration: 269 }
const kugouItem = (over = {}) => ({
  mid: 'b3a52a7a958bf0aed0ebfba2e9a818b7',
  title: '晴天',
  artist: '周杰伦',
  duration: 269,
  musicInfo: { hash: 'b3a52a7a958bf0aed0ebfba2e9a818b7' },
  ...over,
})

test('酷狗同曲匹配：歌名歌手时长都对上才命中', () => {
  const hit = pickKugouMatch([kugouItem()], TX_TRACK)
  assert.equal(hit?.mid, 'b3a52a7a958bf0aed0ebfba2e9a818b7')
})

test('酷狗同曲匹配：伴奏、翻唱、时长差过大都拒绝', () => {
  assert.equal(pickKugouMatch([kugouItem({ title: '晴天 (KTV版伴奏)' })], TX_TRACK), null)
  assert.equal(pickKugouMatch([kugouItem({ artist: 'RyaVocal' })], TX_TRACK), null)
  assert.equal(pickKugouMatch([kugouItem({ duration: 276 })], TX_TRACK), null)
  assert.equal(pickKugouMatch([], TX_TRACK), null)
})

test('酷狗同曲匹配：同名候选取歌手与时长更接近的一条', () => {
  const wrong = kugouItem({ mid: 'wrong', artist: '某翻唱歌手', duration: 264 })
  const exact = kugouItem({ mid: 'exact', artist: '周杰伦', duration: 268 })
  assert.equal(pickKugouMatch([wrong, exact], TX_TRACK)?.mid, 'exact')
})

test('酷我档位：请求 320k 只给 128k 时降级为标准，不判失败', () => {
  assert.equal(kuwoActualQuality({ bitrate: 128, format: 'mp3' }), 'standard')
  assert.equal(kuwoActualQuality({ bitrate: 320, format: 'mp3' }), 'high')
  assert.equal(kuwoActualQuality({ bitrate: 1000, format: 'flac' }), 'lossless')
})

test('酷我档位：脏码率与缺字段不接收', () => {
  assert.equal(kuwoActualQuality({ bitrate: 1, format: 'mp3' }), '')
  assert.equal(kuwoActualQuality({ bitrate: 48, format: 'mp3' }), '')
  assert.equal(kuwoActualQuality({}), '')
  assert.equal(kuwoActualQuality(undefined), '')
})
