import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  withSourceRetry,
  isRetryableSourceError,
  httpStatusOf,
  runLimited,
} = require('../electron/lib/source-retry.cjs')

test('只把传输层故障判为可重试，鉴权/业务错误不重试', () => {
  assert.equal(
    isRetryableSourceError(Object.assign(new Error('QQ 音源 HTTP 503'), { statusCode: 503 })),
    true,
  )
  assert.equal(
    isRetryableSourceError(Object.assign(new Error('QQ 音源 HTTP 403'), { statusCode: 403 })),
    false,
  )
  assert.equal(
    isRetryableSourceError(Object.assign(new Error('connection reset'), { code: 'ECONNRESET' })),
    true,
  )
  assert.equal(isRetryableSourceError(Object.assign(new Error('登录失效'), { code: 'auth-required' })), false)
  assert.equal(isRetryableSourceError(Object.assign(new Error('no rights'), { code: 'not-playable' })), false)
  assert.equal(isRetryableSourceError(new Error('eapi timeout')), true)
  assert.equal(isRetryableSourceError(new Error('网易云响应 HTTP 502')), true)
  assert.equal(isRetryableSourceError(new Error('参数错误')), false)
  assert.equal(isRetryableSourceError(Object.assign(new Error('nope'), { retryable: false })), false)
})

test('httpStatusOf 能从状态字段或错误消息里取状态码', () => {
  assert.equal(httpStatusOf({ statusCode: 429 }), 429)
  assert.equal(httpStatusOf(new Error('网易云响应 HTTP 503')), 503)
  assert.equal(httpStatusOf(new Error('普通错误')), 0)
})

test('withSourceRetry 对瞬时错误重试一次后成功', async () => {
  let attempts = 0
  const value = await withSourceRetry(
    async () => {
      attempts += 1
      if (attempts === 1) throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })
      return 'ok'
    },
    { attempts: 2, baseDelay: 1, maxDelay: 2 },
  )
  assert.equal(value, 'ok')
  assert.equal(attempts, 2)
})

test('withSourceRetry 不重试业务错误，也不无限重试', async () => {
  let businessCalls = 0
  await assert.rejects(
    () =>
      withSourceRetry(
        async () => {
          businessCalls += 1
          throw new Error('该歌曲暂无版权')
        },
        { attempts: 2, baseDelay: 1, maxDelay: 2 },
      ),
    /暂无版权/,
  )
  assert.equal(businessCalls, 1)

  let transientCalls = 0
  await assert.rejects(
    () =>
      withSourceRetry(
        async () => {
          transientCalls += 1
          throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
        },
        { attempts: 2, baseDelay: 1, maxDelay: 2 },
      ),
    /socket hang up/,
  )
  assert.equal(transientCalls, 2)
})

test('runLimited 保持输入顺序且不超过并发上限', async () => {
  let active = 0
  let maxActive = 0
  const result = await runLimited([1, 2, 3, 4], 2, async (item) => {
    active += 1
    maxActive = Math.max(maxActive, active)
    await new Promise((resolve) => setTimeout(resolve, 8))
    active -= 1
    return item * 2
  })
  assert.deepEqual(result, [2, 4, 6, 8])
  assert.ok(maxActive <= 2, `并发上限应 <= 2，实际 ${maxActive}`)
})
