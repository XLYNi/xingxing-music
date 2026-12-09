import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSuggestCache } from '../electron/lib/suggest-cache.cjs'

/** 记录每次调用的词与信号，按需延迟返回。 */
function makeLoader({ delay = 20, value = (keyword) => [{ word: keyword }] } = {}) {
  /** @type {string[]} */
  const calls = []
  /** @type {AbortSignal[]} */
  const signals = []
  /** @param {string} keyword @param {AbortSignal} signal */
  const load = async (keyword, signal) => {
    calls.push(keyword)
    signals.push(signal)
    await new Promise((r) => setTimeout(r, delay))
    if (signal.aborted) {
      const err = new Error('aborted')
      err.name = 'AbortError'
      throw err
    }
    return value(keyword)
  }
  return { load, calls, signals }
}

test('同一个词在有效期里复用结果，不再打上游', async () => {
  const { load, calls } = makeLoader({ value: (kw) => [{ word: kw }] })
  const suggest = createSuggestCache(load)
  const first = await suggest('晴天')
  const second = await suggest('晴天')
  assert.deepEqual(first, [{ word: '晴天' }])
  assert.deepEqual(second, first)
  assert.equal(calls.length, 1)
})

test('大小写与首尾空格算同一个词', async () => {
  const { load, calls } = makeLoader()
  const suggest = createSuggestCache(load)
  await suggest('Taylor')
  await suggest('  taylor ')
  assert.equal(calls.length, 1)
})

test('同一个词在途时合流，不会自己把自己掐掉', async () => {
  const { load, calls } = makeLoader({ delay: 30 })
  const suggest = createSuggestCache(load)
  const [a, b] = await Promise.all([suggest('晴天'), suggest('晴天')])
  assert.equal(calls.length, 1)
  assert.deepEqual(a, b)
})

test('换词时取消上一次请求，被顶掉的那次返回 null', async () => {
  const { load, signals } = makeLoader({ delay: 30 })
  const suggest = createSuggestCache(load)
  const stale = suggest('晴天')
  const fresh = suggest('雨天')
  assert.equal(await stale, null)
  assert.deepEqual(await fresh, [{ word: '雨天' }])
  assert.equal(signals[0].aborted, true)
  assert.equal(signals[1].aborted, false)
})

test('空结果不入缓存：限流被当成"没有结果"钉住就再也搜不到了', async () => {
  const { load, calls } = makeLoader({ value: () => [] })
  const suggest = createSuggestCache(load)
  await suggest('晴天')
  await suggest('晴天')
  assert.equal(calls.length, 2)
})

test('空词直接返回 null，不触发请求', async () => {
  const { load, calls } = makeLoader()
  const suggest = createSuggestCache(load)
  assert.equal(await suggest('   '), null)
  assert.equal(calls.length, 0)
})

test('过期后重新请求', async () => {
  const { load, calls } = makeLoader()
  const suggest = createSuggestCache(load, { ttl: 0 })
  await suggest('晴天')
  await suggest('晴天')
  assert.equal(calls.length, 2)
})
