import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isDefinitiveResolveError,
  isLocalTrack,
  isPlayTokenCurrent,
  resolveAttemptLimit,
  takePlayToken,
} from '../src/lib/playbackResolve.js'

test('播放取流：业务性无源错误不重试，媒体/超时错误可重试', () => {
  for (const message of [
    '暂无可播放音源',
    '歌曲无版权',
    '需要登录',
    '请先登录后再试',
    '不支持平台',
    '缺少文件路径',
    '缺少可用音质',
    '落雪聚合只接受完整音频：检测到约 30 秒的试听片段（曲目约 240 秒），已跳过',
  ]) {
    assert.equal(isDefinitiveResolveError(new Error(message)), true, message)
  }
  for (const message of ['MEDIA_ERR_SRC_NOT_SUPPORTED', 'ETIMEDOUT', 'fetch failed', '']) {
    assert.equal(isDefinitiveResolveError(new Error(message)), false, message)
  }
})

test('播放取流：本地 2 次、汽水 7 次、其它在线源 5 次', () => {
  assert.equal(isLocalTrack({ source: 'local', path: 'C:\\a.flac' }), true)
  assert.equal(isLocalTrack({ path: 'C:\\a.flac' }), true)
  assert.equal(isLocalTrack({ source: 'qq' }), false)
  assert.equal(resolveAttemptLimit({ source: 'local' }), 2)
  assert.equal(resolveAttemptLimit({ path: 'C:\\a.flac' }), 2)
  assert.equal(resolveAttemptLimit({ source: 'qishui' }), 7)
  assert.equal(resolveAttemptLimit({ source: 'qq' }), 5)
  assert.equal(resolveAttemptLimit({ source: 'lx' }), 5)
  assert.equal(resolveAttemptLimit(null), 5)
})

test('播放令牌：新起播让旧令牌失效，旧异步结果不能回写', () => {
  const ref = { current: 0 }
  const first = takePlayToken(ref)
  assert.equal(isPlayTokenCurrent(ref, first), true)
  const second = takePlayToken(ref)
  assert.equal(second, first + 1)
  assert.equal(isPlayTokenCurrent(ref, first), false)
  assert.equal(isPlayTokenCurrent(ref, second), true)
})
