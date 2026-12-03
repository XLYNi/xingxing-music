import test from 'node:test'
import assert from 'node:assert/strict'
import { asRecord } from '../electron/lib/as-record.cjs'
import { errorMessage, isEnoent } from '../electron/lib/errors.cjs'
import { normalizeError } from '../electron/lib/ipc-result.cjs'
import { sha256 } from '../electron/lib/sha256.cjs'
import { errorText } from '../src/lib/errorText.js'

const cases = [
  [new Error('磁盘已满'), '磁盘已满'],
  [{ message: '上游返回 401' }, '上游返回 401'],
  [{ msg: '登录已过期' }, '登录已过期'],
  ['纯字符串错误', '纯字符串错误'],
  [503, '503'],
  [false, 'false'],
  [null, ''],
  [undefined, ''],
  [{}, ''],
  [{ code: 'EPERM' }, '{"code":"EPERM"}'],
]

test('errorMessage 覆盖对象 message/msg 与各类兜底', () => {
  for (const [input, expected] of cases) {
    assert.equal(errorMessage(input), expected)
  }
  assert.equal(errorMessage(new Error(''), '默认失败'), '默认失败')
  assert.equal(errorMessage(null, '默认失败'), '默认失败')
  assert.equal(errorMessage({}, '默认失败'), '默认失败')
})

test('errorMessage 对循环引用对象退回 fallback', () => {
  const circular = {}
  circular.self = circular
  assert.equal(errorMessage(circular, '无法序列化'), '无法序列化')
})

test('渲染层 errorText 与主进程 errorMessage 口径一致', () => {
  for (const [input, expected] of cases) {
    assert.equal(errorText(input), expected)
  }
  assert.equal(errorText(new Error(''), '默认失败'), '默认失败')
})

test('normalizeError 复用共享口径并保留 IPC 兜底文案', () => {
  assert.equal(normalizeError({ message: '处理失败' }), '处理失败')
  assert.equal(normalizeError(undefined), 'IPC 调用失败')
  assert.equal(normalizeError({}), 'IPC 调用失败')
})

test('isEnoent 只识别 Error 上的 ENOENT code', () => {
  const err = Object.assign(new Error('no such file'), { code: 'ENOENT' })
  assert.equal(isEnoent(err), true)
  assert.equal(isEnoent(new Error('other')), false)
  assert.equal(isEnoent({ code: 'ENOENT' }), false)
})

test('asRecord 接受对象、数组原样收下，空值回落空对象', () => {
  assert.deepEqual(asRecord({ a: 1 }), { a: 1 })
  const array = [1, 2]
  assert.equal(asRecord(array), array)
  assert.deepEqual(asRecord(null), {})
  assert.deepEqual(asRecord('text'), {})
})

test('sha256 输出稳定的 hex 摘要', () => {
  assert.equal(sha256(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(sha256(Buffer.from('')), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
})
