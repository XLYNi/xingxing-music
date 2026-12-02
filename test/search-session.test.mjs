import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  beginSearchRequest,
  cancelSearchSession,
  abortable,
  withSearchRequest,
} from '../electron/lib/search-session.cjs'

describe('search-session', () => {
  it('取消同一会话会 abort 其信号，不影响其他会话', () => {
    const a = beginSearchRequest('s1', 'qq')
    const b = beginSearchRequest('s2', 'qq')
    const n = cancelSearchSession('s1')
    assert.equal(n, 1)
    assert.equal(a.signal.aborted, true)
    assert.equal(b.signal.aborted, false)
    a.finish()
    b.finish()
  })

  it('同一会话同一音源重复发起时旧信号让位', () => {
    const first = beginSearchRequest('s1', 'lx:tx')
    const second = beginSearchRequest('s1', 'lx:tx')
    assert.equal(first.signal.aborted, true)
    assert.equal(second.signal.aborted, false)
    first.finish()
    second.finish()
  })

  it('finish 只清理自己，不会误删后来者', () => {
    const first = beginSearchRequest('s1', 'qq')
    const second = beginSearchRequest('s1', 'qq')
    first.finish()
    assert.equal(second.signal.aborted, false)
    assert.equal(cancelSearchSession('s1'), 1)
    second.finish()
  })

  it('abortable 在取消时以 AbortError 拒绝', async () => {
    const ctrl = new AbortController()
    const task = abortable(new Promise(() => {}), ctrl.signal)
    ctrl.abort()
    await assert.rejects(task, (err) => err.name === 'AbortError' && err.code === 'ABORT_ERR')
  })

  it('withSearchRequest 取消后及时返回，不等待底层任务', async () => {
    let settled = false
    const task = withSearchRequest('s1', 'qq', () => new Promise(() => {})).then(
      () => {
        settled = true
      },
      (err) => {
        settled = err.name === 'AbortError'
      },
    )
    await Promise.resolve()
    cancelSearchSession('s1')
    await task
    assert.equal(settled, true)
  })
})
