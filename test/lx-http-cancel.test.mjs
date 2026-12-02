import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { requestAsync } from '../electron/lx/http-client.cjs'

describe('lx-http-cancel', () => {
  it('已取消的信号会在发请求前直接拒绝', async () => {
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(
      requestAsync('https://example.com/', { signal: controller.signal }),
      (err) => err.name === 'AbortError' && err.code === 'ABORT_ERR',
    )
  })
})
