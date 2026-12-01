import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
// 下载器默认拒绝内网地址；这里只为本地回环测试临时放行 lookup/私网校验，不改生产代码。node --test 默认按文件隔离进程，不会影响其他用例。
const guard = require('../electron/net/remote-guard.cjs')
const origHost = guard.isPrivateHost
const origLookup = guard.safeLookup
guard.isPrivateHost = () => false
guard.safeLookup = (_host, _opts, cb) => cb(null, '127.0.0.1', 4)
const downloaderPath = require.resolve('../electron/net/downloader.cjs')
delete require.cache[downloaderPath]
const { downloadTo, isCancelledError, cancelledError } = require(downloaderPath)

async function withServer(handler, fn) {
  const server = http.createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'xx-downloader-'))
  try {
    return await fn(dir)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

test('downloadTo：下载完成返回真实大小并上报进度', async () => {
  await withTempDir(async (dir) => {
    const body = Buffer.alloc(64 * 1024, 7)
    await withServer(
      (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': String(body.length) })
        res.end(body)
      },
      async (base) => {
        const dest = path.join(dir, 'normal.part')
        const progress = []
        const info = await downloadTo(`${base}/audio`, dest, 0, (p) => progress.push(p))
        assert.equal(info.received, body.length)
        assert.equal(info.contentType, 'audio/mpeg')
        assert.equal((await fsp.stat(dest)).size, body.length)
        assert.ok(progress.length >= 1)
        assert.equal(progress.at(-1).total, body.length)
      },
    )
  })
})

test('downloadTo：下载中 abort 会以取消错误拒绝并停止写流', async () => {
  await withTempDir(async (dir) => {
    await withServer(
      (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': String(512 * 1024) })
        res.write(Buffer.alloc(16 * 1024, 1))
        // 故意不结束响应，让下载停在半路，等客户端 abort。
      },
      async (base) => {
        const dest = path.join(dir, 'aborted.part')
        const ac = new AbortController()
        const p = downloadTo(
          `${base}/slow`,
          dest,
          0,
          ({ received }) => {
            if (received > 0) ac.abort()
          },
          ac.signal,
        )
        await assert.rejects(p, (err) => isCancelledError(err))
        // 给写流销毁留一拍，确认不会继续增长。
        await new Promise((r) => setTimeout(r, 100))
        const size = fs.existsSync(dest) ? fs.statSync(dest).size : 0
        assert.ok(size < 512 * 1024, `part 不应写满：${size}`)
      },
    )
  })
})

test('downloadTo：调用前已 abort 直接拒绝，不发请求', async () => {
  const err = cancelledError()
  assert.equal(isCancelledError(err), true)
  assert.equal(isCancelledError(new Error('x')), false)
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(
    downloadTo('http://example.com/a', path.join(os.tmpdir(), 'x.part'), 0, null, ac.signal),
    (e) => isCancelledError(e),
  )
})

test.after(() => {
  guard.isPrivateHost = origHost
  guard.safeLookup = origLookup
})
