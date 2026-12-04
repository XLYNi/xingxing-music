import test from 'node:test'
import assert from 'node:assert/strict'
import { LX_RETRY_MS, LX_TTL_MS, isLxStale, lxAgoLabel, withTimeout } from '../src/lib/lxFreshness.js'

/*
 * 落雪的新鲜度口径：这些常量决定"进页要不要重拉"，改错会变成请求风暴或永远不更新，
 * 所以边界（刚好到期、差 1ms）都要钉住。
 */
test('isLxStale：未加载过与刚好到期都算过期，TTL 前 1ms 仍新鲜', () => {
  const now = 1_700_000_000_000
  assert.equal(isLxStale(0, now), true)
  assert.equal(isLxStale(now - LX_TTL_MS + 1, now), false)
  assert.equal(isLxStale(now - LX_TTL_MS, now), true)
  // 失败冷却：默认 TTL 下 60 秒当然还算新鲜，换成重试窗口后到点即过期。
  assert.equal(isLxStale(now - LX_RETRY_MS + 1, now, LX_RETRY_MS), false)
  assert.equal(isLxStale(now - LX_RETRY_MS, now, LX_RETRY_MS), true)
})

test('lxAgoLabel：刚刚 / 分钟 / 小时 / 跨天回落日期', () => {
  const now = 1_700_000_000_000
  assert.equal(lxAgoLabel(0, now), '尚未更新')
  assert.equal(lxAgoLabel(now - 30_000, now), '刚刚')
  assert.equal(lxAgoLabel(now - 3 * 60_000, now), '3 分钟前')
  assert.equal(lxAgoLabel(now - 2 * 3600_000, now), '2 小时前')
  assert.equal(lxAgoLabel(now + 60_000, now), '刚刚')
  assert.match(lxAgoLabel(now - 30 * 3600_000, now), /\d/)
})

/*
 * 落雪接口偶发有请求不返回，会把整页的 Promise.all 挂死、刷新按钮永久禁灰。
 * withTimeout 的作用是保证每条支路一定有结果，所以两件事都要钉住：
 * 按时返回就透传真实值，超时就给 fallback 而不是 reject。
 */
test('withTimeout：按时完成透传原值，超时给 fallback 且不抛错', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 1000, null), 'ok')
  assert.equal(await withTimeout(Promise.resolve(null), 1000, 'x'), null)
  assert.equal(await withTimeout(new Promise(() => {}), 20, null), null)
  assert.equal(await withTimeout(new Promise(() => {}), 20, 'fallback'), 'fallback')
})
