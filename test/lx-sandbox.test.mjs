import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { buildEngine, buildResponseEnvelope } = require('../electron/lx/engine-sandbox.cjs')

const SOURCE_HEADER = `
lx.send('inited', { sources: { test: { name: '测试源' } } })
`

/** @param {unknown} value */
function asRecord(value) {
  assert.ok(value && typeof value === 'object', 'expected object')
  return /** @type {Record<string, any>} */ (value)
}

test('沙箱逃逸回归：拿不到宿主 Function / process / 可用 Error.prepareStackTrace', async () => {
  const script = `
${SOURCE_HEADER}
lx.on('request', async () => globalThis.__probe)
function probe(thunk) {
  try {
    var out = thunk()
    return 'OK:' + String(out)
  } catch (e) {
    return 'ERR:' + (e && e.name ? e.name : String(e))
  }
}
globalThis.__probe = {
  processType: typeof process,
  requireType: typeof require,
  moduleType: typeof module,
  bufferCtor: probe(function () { return Buffer.constructor('return process')().pid }),
  objectCtor: probe(function () { return ({}).constructor.constructor('return process')().pid }),
  requestCtor: probe(function () { return lx.request.constructor('return process')().pid }),
  urlCtor: probe(function () { return URL.constructor('return process')().pid }),
  bufferInstanceOf: Buffer.from('a') instanceof Buffer,
  bufferProtoIsSandbox: Object.getPrototypeOf(Buffer.from('a')) === Buffer.prototype,
  prepareStackTraceType: typeof Error.prepareStackTrace,
  stackType: typeof new Error('x').stack,
  errorAssign: (function () {
    var value = 'untouched'
    try {
      globalThis.Error = function FakeError() {}
      value = typeof FakeError.prepareStackTrace
    } catch (e) {
      value = 'threw'
    }
    return value
  })(),
  stackStillString: typeof new Error('y').stack,
  windowIsGlobal: window === globalThis && self === globalThis,
}
`
  const engine = buildEngine(script, 'escape.js', () => () => {})
  const out = asRecord(await engine.call('test', 'probe', {}))
  assert.equal(out.ok, true)
  const probe = asRecord(out.data)
  assert.equal(probe.processType, 'undefined')
  assert.equal(probe.requireType, 'undefined')
  assert.equal(probe.moduleType, 'undefined')
  for (const key of ['bufferCtor', 'objectCtor', 'requestCtor', 'urlCtor']) {
    assert.match(String(probe[key]), /^ERR:/, key)
  }
  assert.equal(probe.bufferInstanceOf, true)
  assert.equal(probe.bufferProtoIsSandbox, true)
  assert.equal(probe.prepareStackTraceType, 'undefined')
  assert.equal(probe.stackType, 'string')
  assert.ok(probe.errorAssign === 'undefined' || probe.errorAssign === 'threw')
  assert.equal(probe.stackStillString, 'string')
  assert.equal(probe.windowIsGlobal, true)
})

test('Buffer / 编解码 / TextEncoder / URL / crypto 门面行为正确', async () => {
  const script = `
// @name api.js
// @version 1.0.0
// @description sandbox api test
${SOURCE_HEADER}
function makeResult() {
  var out = {}
  var text = '你好😀'
  var buf = Buffer.from(text, 'utf8')
  out.utf8 = buf.toString('utf8')
  out.b64 = buf.toString('base64')
  out.b64url = buf.toString('base64url')
  out.hex = buf.toString('hex')
  out.back = Buffer.from(out.b64, 'base64').toString('utf8')
  out.backUrl = Buffer.from(out.b64url, 'base64url').toString('utf-8')
  out.fromHex = Buffer.from('6162', 'hex').toString()
  out.latin = Buffer.from('AB', 'latin1').toString('latin1')
  out.ascii = buf.toString('ascii')
  out.ucs = Buffer.from('AZ', 'ucs2').toString('utf16le')
  out.unknownEncoding = 'none'
  try { buf.toString('nope') } catch (e) { out.unknownEncoding = e.name }
  out.isEnc = Buffer.isEncoding('base64') && !Buffer.isEncoding('nope')
  out.isBuf = Buffer.isBuffer(buf) && !Buffer.isBuffer({})
  out.byteLen = Buffer.byteLength('你好', 'utf8')
  out.bufToStr = Buffer.bufToString(buf, 'utf8') + Buffer.bufToString('raw')
  out.toJSONType = buf.toJSON().type
  out.alloc = Buffer.alloc(4, 'ab').toString()
  out.allocNum = Buffer.alloc(3, 7).length
  out.allocBad = 'none'
  try { Buffer.alloc(-1) } catch (e) { out.allocBad = e.name }
  var c = Buffer.concat([Buffer.from('ab'), Buffer.from('cd')], 3)
  out.concat = c.toString()
  out.cmp = Buffer.compare(Buffer.from('a'), Buffer.from('b')) === -1 && Buffer.from('a').compare(Buffer.from('a')) === 0
  out.eq = Buffer.from('a').equals(Buffer.from('a')) && !Buffer.from('a').equals(Buffer.from('ab'))
  var target = Buffer.alloc(5)
  out.copied = Buffer.from('xyz').copy(target, 1, 0, 2) + ':' + target.toString('latin1')
  var w = Buffer.alloc(5)
  out.written = w.write('hello', 1, 3, 'utf8') + ':' + w.toString()
  out.len = Buffer.from([1, 2, 3]).length + Buffer.byteLength([1, 2]) + Buffer.byteLength(123)
  out.fromArrayBuffer = Buffer.from(new ArrayBuffer(4)).length
  out.fromView = Buffer.from(new Uint8Array([1, 2])).length
  out.fromJson = Buffer.from({ type: 'Buffer', data: [65] }).toString()
  out.fromTyped = Buffer.from(Uint8Array.from([66])).toString()
  out.sub = Buffer.from('abcd').subarray(1, 3).toString()
  out.slice = Buffer.from('abcd').slice(1, 3).toString()
  out.badFrom = 'none'
  try { Buffer.from(123) } catch (e) { out.badFrom = e.name }
  var te = new TextEncoder()
  out.te = te.encoding + ':' + te.encode('ab').length
  var dest = new Uint8Array(4)
  out.into = JSON.stringify(te.encodeInto('你好', dest))
  var td = new TextDecoder('utf-8')
  out.td = td.encoding + ':' + td.decode(te.encode('你好')) + ':' + td.decode(new ArrayBuffer(1)) + ':' + td.decode(new DataView(new ArrayBuffer(2)))
  out.btoa = btoa('ab')
  out.atob = atob('YWI=')
  out.btoaBad = 'none'
  try { btoa('好') } catch (e) { out.btoaBad = e.name }
  out.atobBad = 'none'
  try { atob('!!!') } catch (e) { out.atobBad = e.name }
  var u = new URL('https://user:pw@Example.com:8443/p a?x=1&y=2#h')
  u.searchParams.append('z', 'a b')
  u.searchParams.append('x', '3')
  u.searchParams.set('x', '9')
  u.searchParams.delete('y')
  u.searchParams.sort()
  out.url = {
    href: u.href, origin: u.origin, host: u.host, hostname: u.hostname, port: u.port, pathname: u.pathname,
    search: u.search, hash: u.hash, username: u.username, password: u.password, protocol: u.protocol,
    keys: Array.from(u.searchParams.keys()), vals: u.searchParams.values().next().value,
    entries: Array.from(u.searchParams.entries()), has: u.searchParams.has('x') && !u.searchParams.has('y'),
    all: u.searchParams.getAll('x').join(','), str: u.searchParams.toString(), json: JSON.stringify(u),
    toString: u.toString(), canParse: URL.canParse('/rel', 'https://a.test') && !URL.canParse('::'),
  }
  u.search = '?q=1&q=2'; u.hash = 'top'; u.pathname = 'p2'; u.username = 'u2'; u.password = 'p2'; u.host = 'b.test:81'; u.hostname='b.test'; u.port='81'; u.protocol='https:'; u.host='b.test'
  out.url2 = u.href + '|' + u.searchParams.getAll('q').join('+')
  u.search = ''; u.hash = ''
  out.url3 = u.href
  var sp = new URLSearchParams('?a=1&b=hello+world&a=2')
  var visited = []
  sp.forEach(function (v, k) { visited.push(k + '=' + v) })
  out.sp = { get: sp.get('a'), all: sp.getAll('a').length, keys: Array.from(sp.keys()).join(','), forEach: visited.join(',') }
  var sp2 = new URLSearchParams([['k', 'v'], ['k2', 'v2']])
  var sp3 = new URLSearchParams(sp2)
  var sp4 = new URLSearchParams({ a: 1, b: 'x y' })
  out.sp2 = sp2.toString() + '|' + sp3.get('k2') + '|' + sp4.toString()
  var u2 = new URL('/rel?q=1', 'https://base.test/dir/page')
  var u3 = new URL('https://ok.test/', 'https://ignored.test/')
  out.u2 = u2.href + '|' + u3.origin
  out.badUrl = 'none'
  try { new URL('http://[bad') } catch (e) { out.badUrl = e.name }
  var rb = lx.utils.crypto.randomBytes(8)
  out.rb = Buffer.isBuffer(rb) && rb.length === 8
  var asyncRb = false
  lx.utils.crypto.randomBytes(4, function (err, data) { asyncRb = !err && Buffer.isBuffer(data) && data.length === 4 })
  out.asyncRb = asyncRb
  out.sha = lx.utils.crypto.createHash('sha256').update('abc').digest('hex')
  out.shaBuf = Buffer.isBuffer(lx.utils.crypto.createHash('sha256').update(Buffer.from('abc')).digest())
  out.hmac = lx.utils.crypto.createHmac('sha256', 'key').update('data').digest('base64')
  out.badHash = lx.utils.crypto.createHash('bogus').digest().length
  out.version = lx.version + ':' + lx.env + ':' + lx.EVENT_NAMES.request + ':' + lx.currentScriptInfo.name
  out.bufferUtils = lx.utils.buffer.isBuffer(rb)
  return out
}
lx.on('request', async function (req) {
  if (req.action === 'api') return makeResult()
  if (req.action === 'asyncRb') {
    return await new Promise(function (resolve) {
      lx.utils.crypto.randomBytes(3, function (err, data) {
        resolve(err ? 'err' : data.length)
      })
    })
  }
  return null
})
`
  const engine = buildEngine(script, 'api.js', () => () => {})
  const res = asRecord(await engine.call('test', 'api', {}))
  assert.equal(res.ok, true)
  const o = asRecord(res.data)
  assert.equal(o.utf8, '你好😀')
  assert.equal(Buffer.from(o.utf8).toString('base64'), o.b64)
  assert.equal(o.b64url.includes('='), false)
  assert.equal(o.back, '你好😀')
  assert.equal(o.backUrl, '你好😀')
  assert.equal(o.fromHex, 'ab')
  assert.equal(o.latin, 'AB')
  assert.equal(o.unknownEncoding, 'TypeError')
  assert.equal(o.isEnc, true)
  assert.equal(o.isBuf, true)
  assert.equal(o.byteLen, 6)
  assert.equal(o.bufToStr, '你好😀raw')
  assert.equal(o.toJSONType, 'Buffer')
  assert.equal(o.alloc, 'abab')
  assert.equal(o.allocNum, 3)
  assert.equal(o.allocBad, 'RangeError')
  assert.equal(o.concat, 'abc')
  assert.equal(o.cmp, true)
  assert.equal(o.eq, true)
  assert.equal(o.copied, '2:\u0000xy\u0000\u0000')
  assert.equal(o.written, '3:\u0000hel\u0000')
  assert.equal(o.len, 5)
  assert.equal(o.fromArrayBuffer, 4)
  assert.equal(o.fromView, 2)
  assert.equal(o.fromJson, 'A')
  assert.equal(o.fromTyped, 'B')
  assert.equal(o.sub, 'bc')
  assert.equal(o.slice, 'bc')
  assert.equal(o.badFrom, 'TypeError')
  assert.equal(o.te, 'utf-8:2')
  assert.equal(JSON.parse(o.into).written, 4)
  assert.match(o.td, /^utf-8:你好/)
  assert.equal(o.btoa, 'YWI=')
  assert.equal(o.atob, 'ab')
  assert.equal(o.btoaBad, 'Error')
  assert.equal(o.atobBad, 'Error')
  assert.equal(o.url.origin, 'https://example.com:8443')
  assert.equal(o.url.hostname, 'example.com')
  assert.equal(o.url.port, '8443')
  assert.equal(o.url.pathname, '/p%20a')
  assert.equal(o.url.hash, '#h')
  assert.equal(o.url.username, 'user')
  assert.equal(o.url.password, 'pw')
  assert.equal(o.url.protocol, 'https:')
  assert.equal(o.url.search, '?x=9&z=a+b')
  assert.equal(o.url.href, 'https://user:pw@example.com:8443/p%20a?x=9&z=a+b#h')
  assert.equal(o.url.vals, '9')
  assert.equal(o.url.has, true)
  assert.equal(o.url.all, '9')
  assert.equal(o.url.str, 'x=9&z=a+b')
  assert.equal(o.url.json, JSON.stringify(o.url.href))
  assert.equal(o.url.toString, o.url.href)
  assert.equal(o.url.canParse, true)
  assert.match(o.url2, /^https:\/\/u2:p2@b\.test\/p2\?q=1&q=2#top\|1\+2$/)
  assert.match(o.url3, /^https:\/\/u2:p2@b\.test\/p2$/)
  assert.equal(o.sp.get, '1')
  assert.equal(o.sp.keys, 'a,b,a')
  assert.equal(o.sp.forEach, 'a=1,b=hello world,a=2')
  assert.equal(o.sp2, 'k=v&k2=v2|v2|a=1&b=x+y')
  assert.equal(o.u2, 'https://base.test/rel?q=1|https://ok.test')
  assert.equal(o.badUrl, 'TypeError')
  assert.equal(o.rb, true)
  assert.equal(o.sha, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(o.shaBuf, true)
  assert.equal(o.hmac, 'UDH+PZicbRU3oBP6bnOdojRj/a7DtwE32Cjjas4iG9A=')
  assert.equal(o.badHash, 0)
  assert.equal(o.version, '2.11.0:desktop:request:api.js')
  assert.equal(o.bufferUtils, true)
  const asyncRes = asRecord(await engine.call('test', 'asyncRb', {}))
  assert.equal(asyncRes.data, 3)
})

test('lx.utils.crypto md5/aesEncrypt/rsaEncrypt 与官方桌面版语义一致', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 })
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' })
  const key = Buffer.from('0123456789abcdef')
  const iv = Buffer.from('abcdef0123456789')
  const script = `
${SOURCE_HEADER}
lx.on('request', async function () {
  var c = lx.utils.crypto
  var cbc = c.aesEncrypt(Buffer.from('hello'), 'aes-128-cbc', Buffer.from('0123456789abcdef'), Buffer.from('abcdef0123456789'))
  var ecb = c.aesEncrypt(Buffer.from('hello'), 'aes-128-ecb', Buffer.from('0123456789abcdef'))
  var rsa = c.rsaEncrypt(Buffer.from('hello'), ${JSON.stringify(pubPem)})
  var def = await lx.utils.zlib.deflate(Buffer.from('hello'))
  var inf = await lx.utils.zlib.inflate(def)
  var badMode = 'none'
  try { c.aesEncrypt(Buffer.from('x'), 'aes-128-cbc', Buffer.from('short'), Buffer.from('abcdef0123456789')) } catch (e) { badMode = e.name }
  var badRsa = 'none'
  try { c.rsaEncrypt(Buffer.alloc(129), ${JSON.stringify(pubPem)}) } catch (e) { badRsa = e.name }
  return {
    md5: c.md5('hello'),
    cbc: cbc.toString('base64'),
    ecb: ecb.toString('base64'),
    rsaIsBuffer: Buffer.isBuffer(rsa),
    rsa: rsa.toString('base64'),
    z: inf.toString(),
    badMode: badMode,
    badRsa: badRsa,
  }
})
`
  const engine = buildEngine(script, 'crypto.js', () => () => {})
  const res = asRecord(await engine.call('test', 'api', {}))
  assert.equal(res.ok, true)
  const o = asRecord(res.data)
  const cipherCbc = crypto.createCipheriv('aes-128-cbc', key, iv)
  const cipherEcb = crypto.createCipheriv('aes-128-ecb', key, null)
  assert.equal(o.md5, crypto.createHash('md5').update('hello').digest('hex'))
  assert.equal(o.cbc, Buffer.concat([cipherCbc.update('hello'), cipherCbc.final()]).toString('base64'))
  assert.equal(o.ecb, Buffer.concat([cipherEcb.update('hello'), cipherEcb.final()]).toString('base64'))
  assert.equal(o.rsaIsBuffer, true)
  const decrypted = crypto.privateDecrypt(
    { key: privateKey, padding: crypto.constants.RSA_NO_PADDING },
    Buffer.from(o.rsa, 'base64'),
  )
  assert.equal(decrypted.length, 128)
  assert.equal(decrypted.subarray(123).toString(), 'hello')
  assert.equal(o.z, 'hello')
  assert.equal(o.badMode, 'Error')
  assert.equal(o.badRsa, 'Error')
})

test('lx.request 桥接：方法/请求头/二进制 body/form/timeout，成功/失败/回调二次调用/取消', async () => {
  /** @type {{ url: string, options: any }[]} */
  const captured = []
  let cancelled = false
  const engine = buildEngine(
    `
${SOURCE_HEADER}
lx.on('request', async function (req) {
  if (req.action === 'run') {
    await new Promise(function (resolve) {
      lx.request('https://ok.test/a', {
        method: 'POST',
        headers: { 'X-A': '1', 'X-Num': 2, 'X-Arr': ['a', 'b'] },
        body: Buffer.from('hello'),
        form: { f: 'v', n: '1' },
        timeout: 500,
      }, function (err, resp, body) {
        globalThis.__ok = { err: err ? err.message : null, status: resp.statusCode, status2: resp.status, headers: resp.headers, body: body, body2: resp.body }
        resolve()
      })
    })
    await new Promise(function (resolve) {
      lx.request('https://throw.test/', function (err, resp) {
        var seen = globalThis.__throwCalls || []
        seen.push({ msg: err ? err.message : null, status: resp ? resp.statusCode : null })
        globalThis.__throwCalls = seen
        if (seen.length === 1) throw new Error('boom')
        resolve()
      })
    })
    await new Promise(function (resolve) {
      lx.request('https://fail.test/', function (err, resp, body) {
        globalThis.__fail = { msg: err && err.message, statusCode: err && err.statusCode, respStatus: resp && resp.statusCode, respStatus2: resp && resp.status, body: body, isError: err instanceof Error }
        resolve()
      })
    })
    await new Promise(function (resolve) {
      lx.request('https://neterr.test/', function (err, resp) {
        globalThis.__neterr = { msg: err && err.message, code: err && err.code, respStatus: resp && resp.statusCode, isError: err instanceof Error }
        resolve()
      })
    })
    var cancel = lx.request('https://cancel.test/', { method: 'GET', body: undefined }, function () {})
    cancel()
    var cancel2 = lx.request('https://sync.test/', function () {})
    cancel2()
    globalThis.__sync = { value: 1, method: 'SYNC-BODY' }
    return { ok: true }
  }
  if (req.action === 'read') {
    return { ok: globalThis.__ok, throwCalls: globalThis.__throwCalls, fail: globalThis.__fail, neterr: globalThis.__neterr }
  }
  return null
})
`,
    'request.js',
    (url, options, cb) => {
      captured.push({ url, options })
      if (url === 'https://ok.test/a') {
        setTimeout(() => {
          cb(
            null,
            { body: { answer: 42 }, statusCode: 200, status: 200, headers: { 'x-h': '1' } },
            { answer: 42 },
          )
        }, 1)
        return () => {
          cancelled = true
        }
      }
      if (url === 'https://throw.test/') {
        setTimeout(() => cb(null, { body: 'ok', statusCode: 200, status: 200, headers: {} }, 'ok'), 1)
        return () => {}
      }
      if (url === 'https://fail.test/') {
        setTimeout(() => {
          const err = Object.assign(new Error('not found'), { statusCode: 404 })
          cb(err, { statusCode: 404, status: 404, headers: {} }, undefined)
        }, 1)
        return () => {}
      }
      if (url === 'https://neterr.test/') {
        setTimeout(() => {
          const err = Object.assign(new Error('dns fail'), { code: 'ENOTFOUND' })
          cb(err, {}, undefined)
        }, 1)
        return () => {}
      }
      if (url === 'https://cancel.test/')
        return () => {
          cancelled = true
        }
      if (url === 'https://sync.test/') {
        cb(null, { body: 'sync', statusCode: 201, status: 201, headers: {} }, 'sync')
        return () => {
          cancelled = true
        }
      }
      return () => {}
    },
  )
  const runRes = asRecord(await engine.call('test', 'run', {}))
  assert.equal(runRes.ok, true)
  const read = asRecord(asRecord(await engine.call('test', 'read', {})).data)
  assert.deepEqual(read.ok, {
    err: null,
    status: 200,
    status2: 200,
    headers: { 'x-h': '1' },
    body: { answer: 42 },
    body2: { answer: 42 },
  })
  assert.deepEqual(
    read.throwCalls.map((x) => x.msg),
    [null, 'boom'],
  )
  assert.equal(read.fail.msg, 'not found')
  assert.equal(read.fail.statusCode, 404)
  assert.equal(read.fail.respStatus, 404)
  assert.equal(read.fail.respStatus2, 404)
  assert.equal(read.fail.body, undefined)
  assert.equal(read.fail.isError, true)
  assert.equal(read.neterr.msg, 'dns fail')
  assert.equal(read.neterr.code, 'ENOTFOUND')
  assert.equal(read.neterr.isError, true)
  assert.equal(cancelled, true)
  const first = captured.find((x) => x.url === 'https://ok.test/a')
  assert.ok(first)
  assert.equal(first.options.method, 'POST')
  assert.equal(first.options.timeout, 500)
  assert.deepEqual(first.options.headers, { 'X-A': '1', 'X-Num': 2, 'X-Arr': ['a', 'b'] })
  assert.ok(Buffer.isBuffer(first.options.body))
  assert.equal(first.options.body.toString(), 'hello')
  assert.deepEqual(first.options.form, { f: 'v', n: '1' })
  assert.equal(captured.find((x) => x.url === 'https://cancel.test/')?.options.method, 'GET')
  assert.equal(captured.find((x) => x.url === 'https://sync.test/')?.options.timeout, undefined)
})

test('startRequest 同步抛错会转成失败信封交给脚本', async () => {
  const engine = buildEngine(
    `
${SOURCE_HEADER}
lx.on('request', async function () {
  return await new Promise(function (resolve) {
    lx.request('https://boom.test/', function (err, resp) {
      resolve({ msg: err && err.message, status: resp && resp.statusCode, isError: err instanceof Error })
    })
  })
})
`,
    'sync-throw.js',
    () => {
      throw new Error('sync throw')
    },
  )
  const res = asRecord(await engine.call('test', 'x', {}))
  assert.equal(res.ok, true)
  assert.deepEqual(res.data, { msg: 'sync throw', isError: true })
})

test('定时器回沙箱执行；回调抛错不拖垮后续调用与调用结果，支持 clearTimeout/clearInterval', async () => {
  const engine = buildEngine(
    `
${SOURCE_HEADER}
var timeoutHits = 0
var intervalHits = 0
var clearedHits = 0
lx.on('request', async function (req) {
  if (req.action === 'schedule') {
    setTimeout(function (a, b) { timeoutHits += a + b }, 5, 1, 2)
    setTimeout(function () { clearedHits += 1 }, 100)
    var id = setTimeout(function () { clearedHits += 100 }, 5)
    clearTimeout(id)
    var iv = setInterval(function () {
      intervalHits += 1
      if (intervalHits >= 2) clearInterval(iv)
    }, 5)
    setTimeout(function () { throw new Error('timer boom') }, 1)
    setTimeout(function () { clearedHits += 1000 }, 50)
    clearTimeout('not-exist')
    return 'scheduled'
  }
  if (req.action === 'state') return { timeoutHits: timeoutHits, intervalHits: intervalHits, clearedHits: clearedHits }
  if (req.action === 'badTimer') {
    try { setTimeout('not fn', 1) } catch (e) {}
    setTimeout(function () {}, -5)
    setTimeout(function () {}, 1e12)
    return 'ok'
  }
  return null
})
`,
    'timers.js',
    () => () => {},
  )
  const sched = asRecord(await engine.call('test', 'schedule', {}))
  assert.equal(sched.data, 'scheduled')
  await new Promise((r) => setTimeout(r, 120))
  const state = asRecord(asRecord(await engine.call('test', 'state', {})).data)
  assert.deepEqual(state, { timeoutHits: 3, intervalHits: 2, clearedHits: 1001 })
  const bad = asRecord(await engine.call('test', 'badTimer', {}))
  assert.equal(bad.data, 'ok')
  await new Promise((r) => setTimeout(r, 20))
  const after = asRecord(await engine.call('test', 'state', {}))
  assert.equal(after.ok, true)
})

test('调用错误与结果序列化失败会回传失败消息', async () => {
  const engine = buildEngine(
    `
${SOURCE_HEADER}
lx.on('request', async function (req) {
  if (req.action === 'throw') throw new Error('handler exploded')
  if (req.action === 'throwString') throw 'plain failure'
  if (req.action === 'circular') {
    var o = {}
    o.self = o
    return o
  }
  if (req.action === 'data') return { info: req.info }
})
`,
    'errors.js',
    () => () => {},
  )
  const thrown = asRecord(await engine.call('test', 'throw', {}))
  assert.deepEqual(thrown, { ok: false, msg: 'handler exploded' })
  const thrownStr = asRecord(await engine.call('test', 'throwString', {}))
  assert.deepEqual(thrownStr, { ok: false, msg: 'plain failure' })
  const circular = asRecord(await engine.call('test', 'circular', {}))
  assert.equal(circular.ok, false)
  assert.match(String(circular.msg), /序列化/)
  const data = asRecord(await engine.call('test', 'data', { a: 1 }))
  assert.deepEqual(data, { ok: true, data: { info: { a: 1 } } })
})

test('初始化失败路径：无 request 处理器 / 无 sources / 脚本抛错都会清理并抛出', async () => {
  assert.throws(
    () => buildEngine('globalThis.__x = 1', 'no-handler.js', () => () => {}),
    /未注册 request 处理器/,
  )
  assert.throws(
    () => buildEngine("lx.on('request', async function () { return 1 })", 'no-sources.js', () => () => {}),
    /未声明任何可用平台/,
  )
  assert.throws(() => buildEngine('throw new Error("load bomb")', 'bomb.js', () => () => {}), /load bomb/)
  // 非 function 的 request 处理器不会被当成已注册
  assert.throws(
    () =>
      buildEngine(
        "lx.on('request', 123); lx.send('inited', { sources: { a: {} } })",
        'bad-handler.js',
        () => () => {},
      ),
    /未注册 request 处理器/,
  )
  // 加载期创建了定时器/在途请求，失败时也会清理，不残留宿主句柄
  let timerCleared = false
  let requestCancelled = false
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  globalThis.setTimeout = (fn, ms) => {
    const handle = realSetTimeout(fn, ms)
    return handle
  }
  globalThis.clearTimeout = (handle) => {
    timerCleared = true
    realClearTimeout(handle)
  }
  try {
    assert.throws(
      () =>
        buildEngine(
          `
${SOURCE_HEADER}
lx.on('request', function () {})
setTimeout(function () {}, 10000)
lx.request('https://slow.test/', function () {})
throw new Error('late bomb')
`,
          'cleanup.js',
          () => () => {
            requestCancelled = true
          },
        ),
      /late bomb/,
    )
  } finally {
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
  }
  assert.equal(timerCleared, true)
  assert.equal(requestCancelled, true)
})

test('buildResponseEnvelope 处理成功、错误、缺省状态和不可序列化响应', () => {
  const ok = JSON.parse(
    buildResponseEnvelope(null, { body: { a: 1 }, statusCode: 200, headers: { h: '1' } }, { a: 1 }),
  )
  assert.deepEqual(ok, {
    ok: true,
    resp: { body: { a: 1 }, statusCode: 200, status: 200, headers: { h: '1' } },
  })
  const fallbackBody = JSON.parse(buildResponseEnvelope(null, { statusCode: 0 }, 'raw'))
  assert.equal(fallbackBody.ok, true)
  assert.equal(fallbackBody.resp.body, 'raw')
  const err = Object.assign(new Error('denied'), { statusCode: 403 })
  const bad = JSON.parse(buildResponseEnvelope(err, { statusCode: 403, status: 403 }, undefined))
  assert.equal(bad.ok, false)
  assert.equal(bad.error.message, 'denied')
  assert.equal(bad.error.statusCode, 403)
  assert.equal(bad.resp.statusCode, 403)
  assert.equal(bad.resp.status, 403)
  const plainErr = JSON.parse(buildResponseEnvelope(new Error('plain'), undefined, undefined))
  assert.equal(plainErr.error.message, 'plain')
  assert.equal(plainErr.error.statusCode, undefined)
  assert.equal(plainErr.resp.statusCode, undefined)
  const circular = {}
  circular.self = circular
  const broken = JSON.parse(buildResponseEnvelope(null, { body: circular, statusCode: 200 }, circular))
  assert.equal(broken.ok, false)
  assert.match(broken.error.message, /circular|无法序列化/)
})
