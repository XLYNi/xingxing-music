import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Module from 'node:module'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const storePath = require.resolve('../electron/secure-store.cjs')

function makeFake({ available = true, packaged = true, encryptThrows = false, decryptThrows = false } = {}) {
  return {
    app: { isPackaged: packaged },
    safeStorage: {
      async isAsyncEncryptionAvailable() {
        return available
      },
      async encryptStringAsync(value) {
        if (encryptThrows) throw new Error('encrypt failed')
        return Buffer.from('TEST:' + value, 'utf8')
      },
      async decryptStringAsync(value) {
        if (decryptThrows) throw new Error('decrypt failed')
        const text = Buffer.from(value).toString('utf8')
        if (!text.startsWith('TEST:')) throw new Error('bad ciphertext')
        return { result: text.slice(5), shouldReEncrypt: false }
      },
    },
  }
}

function loadStore(fake) {
  delete require.cache[storePath]
  const original = Module._load
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fake
    return original.call(this, request, parent, isMain)
  }
  try {
    return require(storePath)
  } finally {
    Module._load = original
  }
}

function tempFile(name = 'cred.bin') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-secure-'))
  return path.join(dir, name)
}

test('safeStorage 可用时写入密文，重新初始化可读回', async () => {
  const file = tempFile()
  const store = loadStore(makeFake())
  await store.init([])
  const result = await store.write(file, 'cookie-value')
  assert.equal(result.ok, true)
  const raw = fs.readFileSync(file, 'utf8')
  assert.ok(raw.startsWith('SS1:'), '落盘应为 SS1 密文前缀')
  assert.ok(!raw.includes('cookie-value'), '不得出现明文')

  const reopened = loadStore(makeFake())
  await reopened.init([file])
  assert.equal(reopened.read(file), 'cookie-value')
})

test('安装态 safeStorage 不可用时拒绝明文落盘，但内存缓存仍可读', async () => {
  const file = tempFile()
  const store = loadStore(makeFake({ available: false, packaged: true }))
  await store.init([])
  const result = await store.write(file, 'secret')
  assert.equal(result.ok, false)
  assert.match(result.error, /阻止明文/)
  assert.equal(fs.existsSync(file), false, '失败时不得创建明文文件')
  assert.equal(store.read(file), 'secret')
})

test('密文损坏时 init 不覆盖原文件，也不崩溃', async () => {
  const file = tempFile()
  fs.writeFileSync(file, 'SS1:AAAA', 'utf8')
  const store = loadStore(makeFake({ decryptThrows: true }))
  await store.init([file])
  assert.equal(fs.readFileSync(file, 'utf8'), 'SS1:AAAA')
})

test('连续写入按顺序落盘，flush 返回最终值', async () => {
  const file = tempFile()
  const store = loadStore(makeFake())
  await store.init([])
  await Promise.all([store.write(file, 'first'), store.write(file, 'second')])
  const flushed = await store.flush()
  assert.equal(flushed.ok, true)
  const reopened = loadStore(makeFake())
  await reopened.init([file])
  assert.equal(reopened.read(file), 'second')
})

test('加密失败会通过 write/flush 上报，且不落明文', async () => {
  const file = tempFile()
  const store = loadStore(makeFake({ encryptThrows: true }))
  await store.init([])
  const result = await store.write(file, 'secret')
  assert.equal(result.ok, false)
  assert.match(result.error, /加密失败/)
  const flushed = await store.flush()
  assert.equal(flushed.ok, false)
  assert.equal(flushed.failures.length, 1)
  assert.equal(fs.existsSync(file), false)
})
