import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { resolveStreamWithRetry } from '../src/lib/streamResolver.js'

const noWait = () => Promise.resolve()

describe('streamResolver', () => {
  it('首次取流和装载成功就直接返回', async () => {
    let resolves = 0
    let loads = 0
    const out = await resolveStreamWithRetry({
      resolve: async () => {
        resolves += 1
        return { url: 'https://cdn.test/a.mp3' }
      },
      load: async () => {
        loads += 1
        return true
      },
      wait: noWait,
    })
    assert.equal(out.status, 'ok')
    assert.equal(out.result, true)
    assert.equal(resolves, 1)
    assert.equal(loads, 1)
  })

  it('装载阶段遇到不可解码的音频才作废旧地址', async () => {
    let resolves = 0
    let invalidates = 0
    let retries = 0
    const out = await resolveStreamWithRetry({
      maxAttempts: 3,
      resolve: async (attempt) => {
        resolves += 1
        return { url: `https://cdn.test/${attempt}.mp3` }
      },
      load: async (cached, attempt) => {
        if (attempt === 0) {
          // audioLoad 在 audio.error.code 为 3/4 时打这个标记
          throw Object.assign(new Error('音频解码失败'), { mediaFatal: true })
        }
        return cached.url
      },
      invalidate: () => {
        invalidates += 1
      },
      onRetry: () => {
        retries += 1
      },
      wait: noWait,
    })
    assert.equal(out.status, 'ok')
    assert.equal(out.cached.url, 'https://cdn.test/1.mp3')
    assert.equal(resolves, 2)
    assert.equal(invalidates, 1)
    assert.equal(retries, 1)
  })

  it('超时与自动播放被拒只换地址重试，不清掉已缓存的音频', async () => {
    let invalidates = 0
    let loads = 0
    const out = await resolveStreamWithRetry({
      maxAttempts: 3,
      resolve: async (attempt) => ({ url: `https://cdn.test/${attempt}.mp3` }),
      load: async (cached, attempt) => {
        loads += 1
        if (attempt === 0) throw new Error('音频加载超时')
        if (attempt === 1) {
          const e = new Error('play() failed because the user did not interact')
          e.name = 'NotAllowedError'
          throw e
        }
        return cached.url
      },
      invalidate: () => {
        invalidates += 1
      },
      wait: noWait,
    })
    assert.equal(out.status, 'ok')
    assert.equal(loads, 3)
    assert.equal(invalidates, 0, '超时/自动播放被拒不该删磁盘缓存')
  })

  it('本地文件重试复用第一次解析结果，不触发在线缓存失效', async () => {
    let resolves = 0
    let invalidates = 0
    const out = await resolveStreamWithRetry({
      isLocal: true,
      maxAttempts: 2,
      resolve: async () => {
        resolves += 1
        return { url: 'local-audio:///music/a.flac' }
      },
      load: async (cached, attempt) => {
        if (attempt === 0) throw new Error('音频加载超时')
        return cached.url
      },
      invalidate: () => {
        invalidates += 1
      },
      wait: noWait,
    })
    assert.equal(out.status, 'ok')
    assert.equal(resolves, 1)
    assert.equal(invalidates, 0)
  })

  it('确定性错误立即停止，不再取流或等待', async () => {
    let resolves = 0
    let invalidates = 0
    const out = await resolveStreamWithRetry({
      maxAttempts: 5,
      resolve: async () => {
        resolves += 1
        return { url: 'https://cdn.test/a.mp3' }
      },
      load: async () => {
        throw new Error('该歌曲暂无版权')
      },
      invalidate: () => {
        invalidates += 1
      },
      wait: noWait,
    })
    assert.equal(out.status, 'failed')
    assert.equal(out.definitive, true)
    assert.equal(out.attempts, 1)
    assert.equal(resolves, 1)
    assert.equal(invalidates, 0)
  })

  it('令牌失效后不再装载迟到的地址', async () => {
    let stale = false
    let loads = 0
    const out = await resolveStreamWithRetry({
      resolve: async () => {
        stale = true
        return { url: 'https://cdn.test/a.mp3' }
      },
      load: async () => {
        loads += 1
        return true
      },
      isStale: () => stale,
      wait: noWait,
    })
    assert.equal(out.status, 'cancelled')
    assert.equal(loads, 0)
  })

  it('重试等待期间令牌失效也返回取消，不进入下一轮', async () => {
    let stale = false
    let loads = 0
    const out = await resolveStreamWithRetry({
      maxAttempts: 3,
      resolve: async () => ({ url: 'https://cdn.test/a.mp3' }),
      load: async () => {
        loads += 1
        throw new Error('音频解码失败')
      },
      wait: async () => {
        stale = true
      },
      isStale: () => stale,
    })
    assert.equal(out.status, 'cancelled')
    assert.equal(loads, 1)
  })

  it('尝试次数耗尽后返回最后一次错误', async () => {
    let loads = 0
    const out = await resolveStreamWithRetry({
      maxAttempts: 2,
      resolve: async (attempt) => ({ url: `https://cdn.test/${attempt}.mp3` }),
      load: async () => {
        loads += 1
        throw new Error(`音频加载超时 ${loads}`)
      },
      wait: noWait,
    })
    assert.equal(out.status, 'failed')
    assert.equal(out.definitive, undefined)
    assert.equal(out.attempts, 2)
    assert.match(out.error.message, /音频加载超时 2/)
  })
})
