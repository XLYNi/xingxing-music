import test from 'node:test'
import assert from 'node:assert/strict'
import { Worker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { encryptQrc } = require('../electron/qrc-codec.cjs')
const workerPath = fileURLToPath(new URL('../electron/qrc-worker.cjs', import.meta.url))

function decryptInWorker(hex) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath)
    const timer = setTimeout(() => {
      worker.terminate()
      reject(new Error('worker timeout'))
    }, 5000)
    worker.once('message', (msg) => {
      clearTimeout(timer)
      worker.terminate()
      resolve(msg)
    })
    worker.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    worker.postMessage({ id: 1, hex })
  })
}

test('QRC worker：加密后的歌词在独立线程里原样解出', async () => {
  const plain = '第一行\n第二行 with ascii'
  const hex = encryptQrc(plain)
  const msg = await decryptInWorker(hex)
  assert.equal(msg.ok, true)
  assert.equal(msg.text, plain)
})

test('QRC worker：损坏数据返回失败而不是崩溃主进程', async () => {
  const msg = await decryptInWorker('')
  assert.equal(msg.ok, false)
  assert.equal(typeof msg.msg, 'string')
})
