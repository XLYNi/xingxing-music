import test from 'node:test'
import assert from 'node:assert/strict'
import { installIpcResultContract, normalizeError } from '../electron/lib/ipc-result.cjs'

function fakeIpcMain() {
  return {
    handlers: new Map(),
    handle(channel, listener) {
      this.handlers.set(channel, listener)
    },
  }
}

test('IPC 异常统一转成 { ok:false, msg }，成功值保持原形状', async () => {
  const ipcMain = fakeIpcMain()
  installIpcResultContract(ipcMain)

  ipcMain.handle('demo-ok', async (_event, value) => ({ list: [value] }))
  ipcMain.handle('demo-boom', async () => {
    throw new Error('数据库写入失败')
  })
  ipcMain.handle('demo-null', async () => null)

  assert.deepEqual(await ipcMain.handlers.get('demo-ok')({}, 7), { list: [7] })
  assert.equal(await ipcMain.handlers.get('demo-null')({}), null)

  const oldError = console.error
  console.error = () => {}
  try {
    assert.deepEqual(await ipcMain.handlers.get('demo-boom')({}), { ok: false, msg: '数据库写入失败' })
  } finally {
    console.error = oldError
  }
})

test('normalizeError 不把异常对象变成 [object Object]', () => {
  assert.equal(normalizeError(new Error('磁盘满了')), '磁盘满了')
  assert.equal(normalizeError('字符串错误'), '字符串错误')
  assert.equal(normalizeError({ code: 'EACCES' }), '{"code":"EACCES"}')
  assert.equal(normalizeError(null), 'IPC 调用失败')
})
