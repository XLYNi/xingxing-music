import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { probeFileSize } = require('../electron/lib/media-size.cjs')

function listen(handler) {
  const server = http.createServer(handler)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: server.address().port, base: `http://127.0.0.1:${server.address().port}` }),
    )
  })
}

test('HEAD 带回 Content-Length 时直接取字节数', async (t) => {
  const { server, base } = await listen((req, res) => {
    if (req.method === 'HEAD' && req.url === '/ok') {
      res.writeHead(200, { 'Content-Length': '1234567', 'Content-Type': 'audio/mpeg' })
      res.end()
      return
    }
    res.writeHead(404)
    res.end()
  })
  t.after(() => server.close())
  assert.equal(await probeFileSize(base + '/ok', { allowPrivate: true }), 1234567)
})

test('CDN 不认 HEAD 时退回 Range 读 Content-Range 总长', async (t) => {
  const { server, base } = await listen((req, res) => {
    if (req.method === 'HEAD') {
      res.writeHead(405)
      res.end()
      return
    }
    if (req.headers.range) {
      res.writeHead(206, { 'Content-Range': 'bytes 0-0/7654321', 'Content-Length': '1' })
      res.end()
      return
    }
    res.writeHead(400)
    res.end()
  })
  t.after(() => server.close())
  assert.equal(await probeFileSize(base + '/norange', { allowPrivate: true }), 7654321)
})

test('不认 Range 但给整段 Content-Length 时也能取到', async (t) => {
  const { server, base } = await listen((req, res) => {
    if (req.method === 'HEAD') {
      res.writeHead(403)
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Length': '4096' })
    res.end()
  })
  t.after(() => server.close())
  assert.equal(await probeFileSize(base + '/plain', { allowPrivate: true }), 4096)
})

test('跟随重定向后再读大小', async (t) => {
  const { server, base } = await listen((req, res) => {
    if (req.url === '/jump') {
      res.writeHead(302, { Location: '/real' })
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Length': '2048' })
    res.end()
  })
  t.after(() => server.close())
  assert.equal(await probeFileSize(base + '/jump', { allowPrivate: true }), 2048)
})

test('拿不到体积时返回 0，不猜', async (t) => {
  const { server, base } = await listen((req, res) => {
    res.writeHead(404)
    res.end()
  })
  t.after(() => server.close())
  assert.equal(await probeFileSize(base + '/missing', { allowPrivate: true }), 0)
  assert.equal(await probeFileSize(''), 0)
  assert.equal(await probeFileSize('not a url'), 0)
})
