import test from 'node:test'
import assert from 'node:assert/strict'
import { copyText } from '../src/pages/settings/clipboard.js'

function makeDocument(copyResult = true) {
  const calls = { append: 0, select: 0, remove: 0, exec: 0 }
  const textarea = {
    value: '',
    style: {},
    setAttribute() {},
    select() {
      calls.select += 1
    },
    remove() {
      calls.remove += 1
    },
  }
  return {
    calls,
    document: {
      createElement(tag) {
        assert.equal(tag, 'textarea')
        return textarea
      },
      body: {
        appendChild(node) {
          assert.equal(node, textarea)
          calls.append += 1
        },
      },
      execCommand(command) {
        assert.equal(command, 'copy')
        calls.exec += 1
        return copyResult
      },
    },
  }
}

test('剪贴板：writeText 成功时不走 execCommand 兜底', async () => {
  const { document, calls } = makeDocument()
  await copyText('https://example.com', {
    clipboard: { writeText: async () => {} },
    document,
  })
  assert.deepEqual(calls, { append: 0, select: 0, remove: 0, exec: 0 })
})

test('剪贴板：writeText 被拒绝时回落到 execCommand', async () => {
  const { document, calls } = makeDocument(true)
  await copyText('https://example.com', {
    clipboard: {
      writeText: async () => {
        throw new Error('NotAllowedError')
      },
    },
    document,
  })
  assert.deepEqual(calls, { append: 1, select: 1, remove: 1, exec: 1 })
})

test('剪贴板：没有异步 API 时直接走 execCommand', async () => {
  const { document, calls } = makeDocument(true)
  await copyText('text', { clipboard: null, document })
  assert.deepEqual(calls, { append: 1, select: 1, remove: 1, exec: 1 })
})

test('剪贴板：兜底也失败时抛出可读错误，并清理 textarea', async () => {
  const { document, calls } = makeDocument(false)
  await assert.rejects(() => copyText('text', { clipboard: null, document }), /不允许写入剪贴板/)
  assert.deepEqual(calls, { append: 1, select: 1, remove: 1, exec: 1 })
})
