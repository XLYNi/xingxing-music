/*
 * LX 音源引擎的 vm 沙箱。
 *
 * 安全模型：
 * - 沙箱内只存在 vm 独立 realm 的原生对象；宿主不再把 Buffer / console / Date / Error / 定时器
 *   等宿主对象直接塞进上下文，堵住 `Buffer.constructor('return process')()` 这类借助宿主
 *   Function 构造器的逃逸。
 * - 宿主只跨边界传原始值（字符串/数字）：进入沙箱的只有 invoke 函数闭包与配置 JSON，
 *   出沙箱的只有 JSON 信封；宿主永远不 throw 回沙箱，也不把宿主对象交给脚本。
 * - Node vm 本身不是安全边界，真正的隔离边界是流程外的 utilityProcess + Permission Model；
 *   沙箱只负责让脚本拿不到宿主对象与宿主 Function。
 */
const vm = require('vm')
const crypto = require('crypto')
const zlib = require('zlib')
const { asRecord } = require('../lib/as-record.cjs')
const { errorMessage } = require('../lib/errors.cjs')

/** @typedef {{ method?: string, headers?: Record<string, string | number | string[]>, body?: unknown, form?: Record<string, string>, timeout?: number }} SandboxRequestOptions */
/** @typedef {{ body?: unknown, statusCode?: number, status?: number, headers?: unknown }} SandboxResponse */
/** @typedef {(err: Error | null, resp?: SandboxResponse, parsed?: unknown) => void} SandboxRequestCallback */
/** @typedef {(url: string, options: SandboxRequestOptions, callback: SandboxRequestCallback) => () => void} StartRequest */

// 沙箱内引导源码：在独立 realm 里执行，所有门面对象（Buffer/URL/console/lx/定时器）都在沙箱内构造。
// 注意：源码里不要出现反引号或 `${`（外层用 String.raw 模板串承载），避免被外层模板语法解释。
const BOOTSTRAP_FACTORY_SRC = String.raw`(function (invoke, configJson) {
  'use strict'
  var globalObj = globalThis
  var jsonParse = JSON.parse
  var jsonStringify = JSON.stringify
  var objectKeys = Object.keys
  var isArray = Array.isArray
  var NativeError = Error
  var NativeUint8Array = Uint8Array
  var NativePromise = Promise
  var NativeProxy = Proxy
  var NativeString = String
  var NativeNumber = Number
  var NativeMath = Math
  var objectDefineProperty = Object.defineProperty
  var arrayBufferIsView = ArrayBuffer.isView
  var fromCharCode = String.fromCharCode
  var typedSubarray = NativeUint8Array.prototype.subarray
  var typedSet = NativeUint8Array.prototype.set
  var numberIsFinite = Number.isFinite
  var OK_ENVELOPE = '{"ok":true}'

  function callHost(op, a, b) {
    try {
      var out = invoke(op, a, b)
      return typeof out === 'string' ? out : ''
    } catch (e) {
      return ''
    }
  }
  function hostEnvelope(op, a, b) {
    var raw = callHost(op, a, b)
    if (!raw) return null
    try {
      var env = jsonParse(raw)
      return env && typeof env === 'object' ? env : null
    } catch (e) {
      return null
    }
  }
  function errorText(e) {
    try {
      if (e && typeof e === 'object' && typeof e.message === 'string' && e.message) return e.message
      return NativeString(e)
    } catch (_) {
      return '音源调用失败'
    }
  }

  // ---------- 编解码（纯沙箱实现，不接触宿主 Buffer） ----------
  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  var B64_LOOKUP = {}
  for (var bi = 0; bi < B64_CHARS.length; bi++) B64_LOOKUP[B64_CHARS[bi]] = bi
  var HEX_CHARS = '0123456789abcdef'

  function normalizeEncoding(enc) {
    if (enc === undefined || enc === null) return 'utf8'
    var e = NativeString(enc).toLowerCase().split('_').join('-')
    if (e === 'utf8' || e === 'utf-8') return 'utf8'
    if (e === 'base64') return 'base64'
    if (e === 'base64url') return 'base64url'
    if (e === 'hex') return 'hex'
    if (e === 'latin1' || e === 'binary') return 'latin1'
    if (e === 'ascii') return 'ascii'
    if (e === 'ucs2' || e === 'ucs-2' || e === 'utf16le' || e === 'utf-16le') return 'utf16le'
    throw new TypeError('Unknown encoding: ' + NativeString(enc))
  }

  function utf8Encode(str) {
    var s = NativeString(str)
    var out = []
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i)
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var d = s.charCodeAt(i + 1)
        if (d >= 0xdc00 && d <= 0xdfff) {
          c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00)
          i++
        } else {
          c = 0xfffd
        }
      } else if (c >= 0xd800 && c <= 0xdfff) {
        c = 0xfffd
      }
      if (c < 0x80) {
        out.push(c)
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
      } else if (c < 0x10000) {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
      } else {
        out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
      }
    }
    return new NativeUint8Array(out)
  }

  function utf8Decode(bytes) {
    var out = ''
    var i = 0
    var len = bytes.length
    while (i < len) {
      var b = bytes[i++]
      if (b < 0x80) {
        out += fromCharCode(b)
      } else if (b >= 0xc2 && b <= 0xdf && i < len) {
        var b1 = bytes[i++]
        out += fromCharCode(((b & 31) << 6) | (b1 & 63))
      } else if (b >= 0xe0 && b <= 0xef && i + 1 < len) {
        var c1 = bytes[i++]
        var c2 = bytes[i++]
        out += fromCharCode(((b & 15) << 12) | ((c1 & 63) << 6) | (c2 & 63))
      } else if (b >= 0xf0 && b <= 0xf4 && i + 2 < len) {
        var d1 = bytes[i++]
        var d2 = bytes[i++]
        var d3 = bytes[i++]
        var cp = ((b & 7) << 18) | ((d1 & 63) << 12) | ((d2 & 63) << 6) | (d3 & 63)
        if (cp > 0x10ffff) cp = 0xfffd
        cp -= 0x10000
        out += fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023))
      } else {
        out += '\ufffd'
      }
    }
    return out
  }

  function base64Encode(bytes, urlSafe) {
    var out = ''
    var len = bytes.length
    for (var i = 0; i < len; i += 3) {
      var b0 = bytes[i]
      var has1 = i + 1 < len
      var has2 = i + 2 < len
      var b1 = has1 ? bytes[i + 1] : 0
      var b2 = has2 ? bytes[i + 2] : 0
      out += B64_CHARS[(b0 >> 2) & 63]
      out += B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)]
      out += has1 ? B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)] : '='
      out += has2 ? B64_CHARS[b2 & 63] : '='
    }
    if (urlSafe) return out.split('+').join('-').split('/').join('_').split('=').join('')
    return out
  }

  function base64Decode(str, urlSafe) {
    var s = NativeString(str)
    if (urlSafe) s = s.split('-').join('+').split('_').join('/')
    var out = []
    var buffer = 0
    var bits = 0
    for (var i = 0; i < s.length; i++) {
      var ch = s[i]
      if (ch === '=') break
      var val = B64_LOOKUP[ch]
      if (val === undefined) continue
      buffer = (buffer << 6) | val
      bits += 6
      if (bits >= 8) {
        bits -= 8
        out.push((buffer >> bits) & 255)
      }
    }
    return new NativeUint8Array(out)
  }

  function hexEncode(bytes) {
    var out = ''
    for (var i = 0; i < bytes.length; i++) {
      out += HEX_CHARS[(bytes[i] >> 4) & 15] + HEX_CHARS[bytes[i] & 15]
    }
    return out
  }

  function hexDecode(str) {
    var s = NativeString(str)
    var out = []
    for (var i = 0; i + 1 < s.length; i += 2) {
      var high = parseInt(s[i], 16)
      var low = parseInt(s[i + 1], 16)
      if (high !== high || low !== low) break
      out.push(((high << 4) | low) & 255)
    }
    return new NativeUint8Array(out)
  }

  function latin1Encode(str) {
    var s = NativeString(str)
    var out = []
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 255)
    return new NativeUint8Array(out)
  }

  function latin1Decode(bytes, ascii) {
    var out = ''
    var chunk = []
    var mask = ascii ? 127 : 255
    for (var i = 0; i < bytes.length; i++) {
      chunk.push(bytes[i] & mask)
      if (chunk.length >= 4096) {
        out += fromCharCode.apply(null, chunk)
        chunk = []
      }
    }
    if (chunk.length) out += fromCharCode.apply(null, chunk)
    return out
  }

  function utf16leEncode(str) {
    var s = NativeString(str)
    var out = []
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i)
      out.push(code & 255, (code >> 8) & 255)
    }
    return new NativeUint8Array(out)
  }

  function utf16leDecode(bytes) {
    var out = ''
    for (var i = 0; i + 1 < bytes.length; i += 2) {
      out += fromCharCode(bytes[i] | (bytes[i + 1] << 8))
    }
    return out
  }

  function bytesFromString(str, enc) {
    var e = normalizeEncoding(enc)
    if (e === 'utf8') return utf8Encode(str)
    if (e === 'base64') return base64Decode(str, false)
    if (e === 'base64url') return base64Decode(str, true)
    if (e === 'hex') return hexDecode(str)
    if (e === 'latin1') return latin1Encode(str)
    if (e === 'ascii') return latin1Encode(str)
    return utf16leEncode(str)
  }

  function bytesToString(bytes, enc) {
    var e = normalizeEncoding(enc)
    if (e === 'utf8') return utf8Decode(bytes)
    if (e === 'base64') return base64Encode(bytes, false)
    if (e === 'base64url') return base64Encode(bytes, true)
    if (e === 'hex') return hexEncode(bytes)
    if (e === 'latin1') return latin1Decode(bytes, false)
    if (e === 'ascii') return latin1Decode(bytes, true)
    return utf16leDecode(bytes)
  }

  function compareBytes(a, b) {
    var len = NativeMath.min(a.length, b.length)
    for (var i = 0; i < len; i++) {
      if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
    }
    if (a.length === b.length) return 0
    return a.length < b.length ? -1 : 1
  }

  // ---------- 沙箱内 Buffer ----------
  class Buffer extends NativeUint8Array {
    constructor(value, second, third) {
      if (typeof value === 'number') {
        super(value > 0 ? NativeMath.floor(value) : 0)
      } else if (typeof value === 'string') {
        super(bytesFromString(value, second))
      } else if (value instanceof ArrayBuffer) {
        super(value, second || 0, third)
      } else if (value && typeof value === 'object' && typeof value.length === 'number') {
        super(value)
      } else {
        super(0)
      }
    }
    toString(enc, start, end) {
      var len = this.length
      var s = start === undefined ? 0 : NativeMath.floor(NativeNumber(start)) || 0
      var e = end === undefined ? len : NativeMath.floor(NativeNumber(end)) || 0
      if (s < 0) s = 0
      if (e > len) e = len
      if (e <= s) return ''
      return bytesToString(typedSubarray.call(this, s, e), enc)
    }
    toJSON() {
      var data = []
      for (var i = 0; i < this.length; i++) data.push(this[i])
      return { type: 'Buffer', data: data }
    }
    equals(other) {
      if (!other || typeof other.length !== 'number' || other.length !== this.length) return false
      for (var i = 0; i < this.length; i++) if (this[i] !== other[i]) return false
      return true
    }
    compare(other) {
      return compareBytes(this, other || [])
    }
    copy(target, targetStart, sourceStart, sourceEnd) {
      if (!target || typeof target.length !== 'number') return 0
      var ts = targetStart === undefined ? 0 : NativeMath.floor(NativeNumber(targetStart)) || 0
      var ss = sourceStart === undefined ? 0 : NativeMath.floor(NativeNumber(sourceStart)) || 0
      var se = sourceEnd === undefined ? this.length : NativeMath.floor(NativeNumber(sourceEnd)) || 0
      if (ss < 0) ss = 0
      if (se > this.length) se = this.length
      if (ts < 0) ts = 0
      if (se <= ss || ts >= target.length) return 0
      var count = NativeMath.min(se - ss, target.length - ts)
      typedSet.call(target, typedSubarray.call(this, ss, ss + count), ts)
      return count
    }
    write(string, offset, length, encoding) {
      var off = 0
      var len = 0
      var enc = 'utf8'
      if (typeof offset === 'string') {
        enc = offset
      } else {
        off = offset === undefined ? 0 : NativeNumber(offset) || 0
        if (typeof length === 'string') {
          enc = length
          len = this.length - off
        } else {
          len = length === undefined ? this.length - off : NativeNumber(length) || 0
          if (encoding !== undefined) enc = encoding
        }
      }
      var bytes = bytesFromString(string, enc)
      var count = NativeMath.min(bytes.length, len, this.length - off)
      if (count <= 0) return 0
      typedSet.call(this, typedSubarray.call(bytes, 0, count), off)
      return count
    }
  }
  Buffer.from = function (value, encOrOffset, length) {
    if (typeof value === 'string') return new Buffer(value, encOrOffset)
    if (value instanceof ArrayBuffer) {
      var off = Number(encOrOffset) || 0
      return new Buffer(new NativeUint8Array(value, off, length === undefined ? undefined : Number(length)))
    }
    if (value && typeof value === 'object') {
      if (value.type === 'Buffer' && isArray(value.data)) return new Buffer(value.data)
      if (typeof value.length === 'number') return new Buffer(value)
    }
    throw new TypeError('The first argument must be a string, Buffer, ArrayBuffer, Array, or Array-like Object')
  }
  Buffer.alloc = function (size, fill, encoding) {
    var len = NativeNumber(size)
    if (!(len >= 0)) throw new RangeError('The value of size is out of range')
    var buf = new Buffer(NativeMath.floor(len))
    if (fill !== undefined && fill !== 0) {
      if (typeof fill === 'number') {
        var byte = fill & 255
        for (var i = 0; i < buf.length; i++) buf[i] = byte
      } else {
        var fbuf = Buffer.from(fill, typeof fill === 'string' ? encoding : undefined)
        if (fbuf.length) {
          for (var j = 0; j < buf.length; j++) buf[j] = fbuf[j % fbuf.length]
        }
      }
    }
    return buf
  }
  Buffer.allocUnsafe = Buffer.alloc
  Buffer.allocUnsafeSlow = Buffer.alloc
  Buffer.concat = function (list, totalLength) {
    if (!isArray(list) || !list.length) return new Buffer(0)
    var total = 0
    for (var i = 0; i < list.length; i++) total += list[i] && typeof list[i].length === 'number' ? list[i].length : 0
    if (totalLength !== undefined) total = NativeMath.max(0, NativeMath.min(total, NativeNumber(totalLength) || 0))
    var out = new Buffer(total)
    var offset = 0
    for (var j = 0; j < list.length && offset < total; j++) {
      var item = list[j]
      if (!item || typeof item.length !== 'number') continue
      var count = NativeMath.min(item.length, total - offset)
      typedSet.call(out, typedSubarray.call(item, 0, count), offset)
      offset += count
    }
    return out
  }
  Buffer.byteLength = function (value, encoding) {
    if (typeof value === 'string') return bytesFromString(value, encoding).length
    if (value && typeof value.length === 'number') return value.length
    return 0
  }
  Buffer.compare = function (a, b) {
    return compareBytes(a || [], b || [])
  }
  Buffer.isBuffer = function (value) {
    return value instanceof Buffer
  }
  Buffer.isEncoding = function (encoding) {
    try {
      normalizeEncoding(encoding)
      return true
    } catch (e) {
      return false
    }
  }
  Buffer.bufToString = function (buf, encoding) {
    if (typeof buf === 'string') return buf
    if (!buf || typeof buf.length !== 'number') return ''
    var view = buf instanceof NativeUint8Array ? buf : new NativeUint8Array(buf)
    return bytesToString(view, encoding)
  }
  Buffer.poolSize = 8192

  // ---------- 文本编解码 / btoa / atob ----------
  class TextEncoder {
    constructor() {
      this.encoding = 'utf-8'
    }
    encode(input) {
      return utf8Encode(input === undefined ? '' : NativeString(input))
    }
    encodeInto(input, dest) {
      var bytes = utf8Encode(input === undefined ? '' : NativeString(input))
      var count = NativeMath.min(bytes.length, dest.length)
      typedSet.call(dest, typedSubarray.call(bytes, 0, count), 0)
      return { read: bytes.length, written: count }
    }
  }
  class TextDecoder {
    constructor(label) {
      this.encoding = label ? NativeString(label).toLowerCase() : 'utf-8'
      this.fatal = false
      this.ignoreBOM = false
    }
    decode(input) {
      if (input === undefined || input === null) return ''
      var bytes
      if (input instanceof NativeUint8Array) bytes = input
      else if (input instanceof ArrayBuffer) bytes = new NativeUint8Array(input)
      else if (arrayBufferIsView(input)) bytes = new NativeUint8Array(input.buffer, input.byteOffset, input.byteLength)
      else bytes = new NativeUint8Array(0)
      return utf8Decode(bytes)
    }
  }
  function btoa(input) {
    var s = NativeString(input)
    var bytes = []
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i)
      if (code > 255) throw new Error('Invalid character')
      bytes.push(code)
    }
    return base64Encode(bytes, false)
  }
  function atob(input) {
    var s = NativeString(input).split('\t').join('').split('\n').join('').split('\f').join('').split('\r').join('').split(' ').join('')
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i)
      var ch = s[i]
      if (ch === '=') break
      var ok = (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || ch === '+' || ch === '/'
      if (!ok) throw new Error('Invalid character')
    }
    return latin1Decode(base64Decode(s, false), false)
  }

  // ---------- URLSearchParams / URL ----------
  function decodeQueryComponent(text) {
    var s = NativeString(text).split('+').join(' ')
    try {
      return decodeURIComponent(s)
    } catch (e) {
      return s
    }
  }
  function encodeQueryComponent(text) {
    var s = encodeURIComponent(NativeString(text)).split('%20').join('+')
    var out = ''
    for (var i = 0; i < s.length; i++) {
      var ch = s[i]
      if (ch === '!' || ch === "'" || ch === '(' || ch === ')' || ch === '~') {
        var h = s.charCodeAt(i).toString(16).toUpperCase()
        out += '%' + (h.length < 2 ? '0' + h : h)
      } else {
        out += ch
      }
    }
    return out
  }
  class URLSearchParams {
    constructor(init) {
      this._list = []
      if (init === undefined || init === null) return
      if (init instanceof URLSearchParams) {
        for (var a = 0; a < init._list.length; a++) this._list.push([init._list[a][0], init._list[a][1]])
      } else if (typeof init === 'string') {
        var str = init.charAt(0) === '?' ? init.slice(1) : init
        if (!str) return
        var parts = str.split('&')
        for (var b = 0; b < parts.length; b++) {
          if (!parts[b]) continue
          var eq = parts[b].indexOf('=')
          var key = eq >= 0 ? parts[b].slice(0, eq) : parts[b]
          var val = eq >= 0 ? parts[b].slice(eq + 1) : ''
          this._list.push([decodeQueryComponent(key), decodeQueryComponent(val)])
        }
      } else if (isArray(init)) {
        for (var c = 0; c < init.length; c++) {
          var pair = init[c]
          if (pair && typeof pair.length === 'number' && pair.length >= 2) this._list.push([NativeString(pair[0]), NativeString(pair[1])])
        }
      } else if (typeof init === 'object') {
        var keys = objectKeys(init)
        for (var d = 0; d < keys.length; d++) this._list.push([keys[d], NativeString(init[keys[d]])])
      }
    }
    append(name, value) {
      this._list.push([NativeString(name), NativeString(value)])
    }
    delete(name) {
      var key = NativeString(name)
      var next = []
      for (var i = 0; i < this._list.length; i++) if (this._list[i][0] !== key) next.push(this._list[i])
      this._list = next
    }
    get(name) {
      var key = NativeString(name)
      for (var i = 0; i < this._list.length; i++) if (this._list[i][0] === key) return this._list[i][1]
      return null
    }
    getAll(name) {
      var key = NativeString(name)
      var out = []
      for (var i = 0; i < this._list.length; i++) if (this._list[i][0] === key) out.push(this._list[i][1])
      return out
    }
    has(name) {
      return this.get(name) !== null
    }
    set(name, value) {
      var key = NativeString(name)
      var val = NativeString(value)
      var found = false
      var next = []
      for (var i = 0; i < this._list.length; i++) {
        if (this._list[i][0] === key) {
          if (!found) {
            next.push([key, val])
            found = true
          }
        } else {
          next.push(this._list[i])
        }
      }
      if (!found) next.push([key, val])
      this._list = next
    }
    sort() {
      this._list.sort(function (a, b) {
        return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0
      })
    }
    keys() {
      var out = []
      for (var i = 0; i < this._list.length; i++) out.push(this._list[i][0])
      return out[Symbol.iterator]()
    }
    values() {
      var out = []
      for (var i = 0; i < this._list.length; i++) out.push(this._list[i][1])
      return out[Symbol.iterator]()
    }
    entries() {
      var out = []
      for (var i = 0; i < this._list.length; i++) out.push([this._list[i][0], this._list[i][1]])
      return out[Symbol.iterator]()
    }
    forEach(cb, thisArg) {
      for (var i = 0; i < this._list.length; i++) cb.call(thisArg, this._list[i][1], this._list[i][0], this)
    }
    toString() {
      var out = ''
      for (var i = 0; i < this._list.length; i++) {
        if (i) out += '&'
        out += encodeQueryComponent(this._list[i][0]) + '=' + encodeQueryComponent(this._list[i][1])
      }
      return out
    }
  }
  class URL {
    constructor(input, base) {
      var spec = { input: NativeString(input), base: base === undefined ? '' : NativeString(base) }
      var env = hostEnvelope('url', jsonStringify(spec), '')
      if (!env || env.ok !== true || !env.data) throw new TypeError('Invalid URL')
      this._d = env.data
      this.searchParams = new URLSearchParams(this._d.search ? this._d.search.slice(1) : '')
    }
    get protocol() { return this._d.protocol }
    set protocol(v) { this._d.protocol = NativeString(v) }
    get username() { return this._d.username }
    set username(v) { this._d.username = NativeString(v) }
    get password() { return this._d.password }
    set password(v) { this._d.password = NativeString(v) }
    get host() { return this._d.host }
    set host(v) { this._d.host = NativeString(v) }
    get hostname() { return this._d.hostname }
    set hostname(v) { this._d.hostname = NativeString(v) }
    get port() { return this._d.port }
    set port(v) { this._d.port = NativeString(v) }
    get pathname() { return this._d.pathname }
    set pathname(v) {
      var p = NativeString(v)
      this._d.pathname = p.charAt(0) === '/' ? p : '/' + p
    }
    get search() {
      var qs = this.searchParams.toString()
      return qs ? '?' + qs : ''
    }
    set search(v) {
      var s = NativeString(v)
      this.searchParams = new URLSearchParams(s.charAt(0) === '?' ? s.slice(1) : s)
    }
    get hash() { return this._d.hash }
    set hash(v) {
      var h = NativeString(v)
      if (!h) this._d.hash = ''
      else this._d.hash = h.charAt(0) === '#' ? h : '#' + h
    }
    get origin() { return this._d.origin }
    get href() {
      var auth = ''
      if (this.username || this.password) {
        auth = this.username + (this.password ? ':' + this.password : '') + '@'
      }
      return this.protocol + '//' + auth + this.host + this.pathname + this.search + this.hash
    }
    toString() { return this.href }
    toJSON() { return this.href }
    static canParse(input, base) {
      try {
        new URL(input, base)
        return true
      } catch (e) {
        return false
      }
    }
  }

  // ---------- 定时器（经宿主定时，回调仍回到沙箱） ----------
  var timerSeq = 0
  var timers = new Map()
  function scheduleTimer(fn, delay, args, repeat) {
    if (typeof fn !== 'function') throw new TypeError('The callback argument must be a function')
    var id = NativeString(++timerSeq)
    var ms = NativeNumber(delay)
    if (!(ms >= 0)) ms = 0
    if (ms > 2147483647) ms = 1
    timers.set(id, { fn: fn, args: args, repeat: repeat })
    callHost('setTimer', id, jsonStringify({ delay: ms, repeat: repeat }))
    return id
  }
  function clearLxTimer(id) {
    var key = NativeString(id)
    if (!timers.has(key)) return
    timers.delete(key)
    callHost('clearTimer', key, '')
  }
  function lxSetTimeout(fn, delay) {
    var args = []
    for (var i = 2; i < arguments.length; i++) args.push(arguments[i])
    return scheduleTimer(fn, delay, args, false)
  }
  function lxSetInterval(fn, delay) {
    var args = []
    for (var i = 2; i < arguments.length; i++) args.push(arguments[i])
    return scheduleTimer(fn, delay, args, true)
  }
  function dispatchTimer(id) {
    var entry = timers.get(id)
    if (!entry) return OK_ENVELOPE
    if (!entry.repeat) timers.delete(id)
    try {
      entry.fn.apply(undefined, entry.args)
      return OK_ENVELOPE
    } catch (e) {
      return jsonStringify({ ok: false, error: { message: errorText(e) } })
    }
  }

  // ---------- lx.utils.crypto ----------
  function toSandboxBuffer(value, encoding) {
    if (value instanceof Buffer) return value
    if (value instanceof NativeUint8Array) return Buffer.from(value)
    if (typeof value === 'string') return Buffer.from(value, encoding)
    if (value && typeof value.length === 'number') return Buffer.from(value)
    return Buffer.from(NativeString(value))
  }
  function randomBytes(size, cb) {
    var n = NativeNumber(size)
    if (!numberIsFinite(n) || n < 0) throw new RangeError('The value of "size" is out of range')
    n = NativeMath.floor(n)
    if (n > 1048576) n = 1048576
    var env = hostEnvelope('randomBytes', NativeString(n), '')
    var buf = Buffer.from(env && env.ok === true && typeof env.data === 'string' ? env.data : '', 'base64')
    if (typeof cb === 'function') {
      NativePromise.resolve().then(function () { cb(null, buf) })
      return undefined
    }
    return buf
  }
  function makeHasher(kind, algorithm, keyBuffer) {
    var chunks = []
    var finished = false
    return {
      update: function (data, encoding) {
        if (finished) throw new NativeError('Digest already called')
        var buf = toSandboxBuffer(data, encoding)
        chunks.push(base64Encode(buf, false))
        return this
      },
      digest: function (encoding) {
        if (finished) throw new NativeError('Digest already called')
        finished = true
        var spec = jsonStringify({ key: keyBuffer ? base64Encode(keyBuffer, false) : '', chunks: chunks })
        var env = hostEnvelope(kind, NativeString(algorithm), spec)
        var out = Buffer.from(env && env.ok === true && typeof env.data === 'string' ? env.data : '', 'base64')
        if (encoding === undefined) return out
        return out.toString(encoding)
      },
    }
  }
  function hostResultBuffer(env, label) {
    if (!env || env.ok !== true || typeof env.data !== 'string') {
      var msg = env && env.error && env.error.message ? env.error.message : label
      throw new NativeError(NativeString(msg))
    }
    return Buffer.from(env.data, 'base64')
  }
  // 与 LX Music 桌面版 lx.utils.crypto 对齐：md5 返回 hex，其余返回 Buffer。
  function md5(str) {
    var env = hostEnvelope('md5', NativeString(str), '')
    if (!env || env.ok !== true || typeof env.data !== 'string') throw new NativeError('md5 计算失败')
    return env.data
  }
  function aesEncrypt(buffer, mode, key, iv) {
    var data = toSandboxBuffer(buffer)
    var keyBuf = toSandboxBuffer(key)
    var ivBuf = iv === undefined || iv === null ? null : toSandboxBuffer(iv)
    var spec = jsonStringify({
      data: base64Encode(data, false),
      key: base64Encode(keyBuf, false),
      iv: ivBuf ? base64Encode(ivBuf, false) : null,
    })
    return hostResultBuffer(hostEnvelope('aesEncrypt', NativeString(mode), spec), 'AES 加密失败')
  }
  function rsaEncrypt(buffer, key) {
    var data = toSandboxBuffer(buffer)
    if (data.length > 128) throw new NativeError('RSA 加密输入超过 128 字节')
    // 与官方实现一致：左补零到 128 字节后做无填充 RSA 公钥加密。
    var padded = Buffer.concat([Buffer.alloc(128 - data.length), data])
    var spec = jsonStringify({ data: base64Encode(padded, false), key: NativeString(key) })
    return hostResultBuffer(hostEnvelope('rsaEncrypt', '', spec), 'RSA 加密失败')
  }
  function transformZlib(op, buffer, label) {
    return NativePromise.resolve().then(function () {
      var data = toSandboxBuffer(buffer)
      var env = hostEnvelope(op, base64Encode(data, false), '')
      return hostResultBuffer(env, label)
    })
  }

  // ---------- lx 对象 ----------
  var info = {}
  try {
    info = jsonParse(configJson) || {}
  } catch (e) {
    info = {}
  }
  var requestHandler = null
  var requestHandlerRegistered = false
  var requestSeq = 0
  var pendingRequests = new Map()

  function encodeRequestBody(body) {
    if (body === undefined) return undefined
    if (body instanceof Buffer || body instanceof NativeUint8Array) {
      return { __lxBuffer: base64Encode(body, false) }
    }
    return body
  }
  function encodeRequestHeaders(headers) {
    var out = {}
    if (!headers || typeof headers !== 'object') return out
    var keys = objectKeys(headers)
    for (var i = 0; i < keys.length; i++) out[keys[i]] = headers[keys[i]]
    return out
  }
  function lxRequest(url, options, callback) {
    var opts = options
    var cb = callback
    if (typeof options === 'function') {
      cb = options
      opts = {}
    }
    if (!opts || typeof opts !== 'object') opts = {}
    var token = NativeString(++requestSeq)
    if (typeof cb === 'function') pendingRequests.set(token, cb)
    var payload = jsonStringify({
      url: NativeString(url),
      method: opts.method === undefined ? 'GET' : NativeString(opts.method),
      headers: encodeRequestHeaders(opts.headers),
      body: encodeRequestBody(opts.body),
      form: opts.form && typeof opts.form === 'object' ? opts.form : undefined,
      timeout: opts.timeout === undefined ? 0 : NativeNumber(opts.timeout) || 0,
    })
    callHost('request', token, payload)
    return function cancel() {
      callHost('cancelRequest', token, '')
    }
  }
  function dispatchRequestResult(token, envelopeJson) {
    var cb = pendingRequests.get(token)
    if (typeof cb !== 'function') return
    pendingRequests.delete(token)
    var env
    try {
      env = jsonParse(envelopeJson)
    } catch (e) {
      env = null
    }
    if (!env || typeof env !== 'object') return
    if (env.ok === true) {
      var r = env.resp || {}
      var resp = { body: r.body, statusCode: r.statusCode, status: r.status, headers: r.headers || {} }
      try {
        cb(null, resp, resp.body)
      } catch (e) {
        try {
          cb(e, resp, resp.body)
        } catch (_) {}
      }
      return
    }
    var infoErr = env.error || {}
    var err = new NativeError(typeof infoErr.message === 'string' && infoErr.message ? infoErr.message : '请求失败')
    if (infoErr.statusCode !== undefined) err.statusCode = infoErr.statusCode
    if (infoErr.code !== undefined) err.code = infoErr.code
    var errResp = { body: undefined, statusCode: undefined, status: undefined }
    if (env.resp && typeof env.resp === 'object') {
      errResp.statusCode = env.resp.statusCode
      errResp.status = env.resp.status
    }
    if (errResp.statusCode === undefined && infoErr.statusCode !== undefined) {
      errResp.statusCode = infoErr.statusCode
      errResp.status = infoErr.status
    }
    try {
      cb(err, errResp, undefined)
    } catch (_) {}
  }
  function dispatchCall(id, payloadJson) {
    var payload = {}
    try {
      payload = jsonParse(payloadJson) || {}
    } catch (e) {
      payload = {}
    }
    var finished = false
    function finish(env) {
      if (finished) return
      finished = true
      var text
      try {
        text = jsonStringify(env)
      } catch (e) {
        text = '{"ok":false,"msg":"\u6e90\u8fd4\u56de\u7ed3\u679c\u65e0\u6cd5\u5e8f\u5217\u5316"}'
      }
      callHost('callResult', id, text)
    }
    try {
      if (typeof requestHandler !== 'function') throw new Error('音源脚本未注册 request 处理器')
      NativePromise.resolve()
        .then(function () {
          return requestHandler({ source: payload.source, action: payload.action, info: payload.info })
        })
        .then(
          function (data) {
            finish({ ok: true, data: data })
          },
          function (e) {
            finish({ ok: false, msg: errorText(e) })
          },
        )
    } catch (e) {
      finish({ ok: false, msg: errorText(e) })
    }
  }

  var lx = {
    version: '2.11.0',
    env: 'desktop',
    currentScriptInfo: info,
    EVENT_NAMES: new NativeProxy({}, { get: function (_t, k) { return NativeString(k) } }),
    utils: {
      buffer: Buffer,
      crypto: {
        randomBytes: randomBytes,
        md5: md5,
        aesEncrypt: aesEncrypt,
        rsaEncrypt: rsaEncrypt,
        createHash: function (algorithm) { return makeHasher('hash', algorithm, null) },
        createHmac: function (algorithm, key) { return makeHasher('hmac', algorithm, toSandboxBuffer(key)) },
      },
      zlib: {
        inflate: function (buffer) { return transformZlib('inflate', buffer, '解压失败') },
        deflate: function (buffer) { return transformZlib('deflate', buffer, '压缩失败') },
      },
    },
    on: function (event, handler) {
      var name = NativeString(event)
      if (name === 'request' && !requestHandlerRegistered) {
        requestHandlerRegistered = true
        requestHandler = handler
        callHost('on', 'request', typeof handler === 'function' ? '1' : '0')
      }
    },
    send: function (event, datas) {
      if (event !== 'inited' || !datas || typeof datas !== 'object') return
      try {
        if (!('sources' in datas)) return
        var sources = datas.sources && typeof datas.sources === 'object' ? datas.sources : {}
        callHost('send', 'inited', jsonStringify(sources))
      } catch (e) {}
    },
    request: lxRequest,
  }

  var quietConsole = {
    log: function () {},
    info: function () {},
    warn: function () {},
    error: function () {},
    debug: function () {},
    group: function () {},
    groupEnd: function () {},
    trace: function () {},
    table: function () {},
    dir: function () {},
    dirxml: function () {},
    time: function () {},
    timeEnd: function () {},
    assert: function () {},
    count: function () {},
    clear: function () {},
  }

  globalObj.console = quietConsole
  globalObj.setTimeout = lxSetTimeout
  globalObj.clearTimeout = clearLxTimer
  globalObj.setInterval = lxSetInterval
  globalObj.clearInterval = clearLxTimer
  globalObj.Buffer = Buffer
  globalObj.URL = URL
  globalObj.URLSearchParams = URLSearchParams
  globalObj.TextEncoder = TextEncoder
  globalObj.TextDecoder = TextDecoder
  globalObj.btoa = btoa
  globalObj.atob = atob
  globalObj.lx = lx
  globalObj.window = globalObj
  globalObj.self = globalObj

  // 锁死 Error 与 prepareStackTrace，堵住经 CallSite 拿到宿主对象的常见逃逸链。
  try {
    objectDefineProperty(NativeError, 'prepareStackTrace', { value: undefined, writable: false, configurable: false })
  } catch (e) {}
  try {
    objectDefineProperty(globalObj, 'Error', { value: NativeError, writable: false, configurable: false })
  } catch (e) {}

  return function dispatch(op, a, b) {
    try {
      if (op === 'requestResult') {
        dispatchRequestResult(NativeString(a), NativeString(b))
        return OK_ENVELOPE
      }
      if (op === 'timer') {
        return dispatchTimer(NativeString(a))
      }
      if (op === 'call') {
        dispatchCall(NativeString(a), NativeString(b))
        return OK_ENVELOPE
      }
      return OK_ENVELOPE
    } catch (e) {
      return jsonStringify({ ok: false, error: { message: errorText(e) } })
    }
  }
})`

/** @param {unknown} value */
function reviveRequestBody(value) {
  const rec = asRecord(value)
  if (typeof rec.__lxBuffer === 'string') return Buffer.from(rec.__lxBuffer, 'base64')
  return value
}

/** @param {Record<string, unknown>} rec */
function sanitizeHeaders(rec) {
  /** @type {Record<string, string | number | string[]>} */
  const out = {}
  for (const key of Object.keys(rec)) {
    const value = rec[key]
    if (typeof value === 'string' || typeof value === 'number') out[key] = value
    else if (Array.isArray(value)) out[key] = value.map((item) => String(item))
  }
  return out
}

/**
 * 把宿主 request 回调结果编码成沙箱可解析的 JSON 信封（只含字符串）。
 * @param {Error | null} err
 * @param {SandboxResponse | undefined} resp
 * @param {unknown} parsed
 */
function buildResponseEnvelope(err, resp, parsed) {
  try {
    if (err) {
      const errRec = asRecord(err)
      const respRec = asRecord(resp)
      const rawCode = Number(errRec.statusCode ?? respRec.statusCode)
      /** @type {{ message: string, statusCode?: number, code?: string }} */
      const error = { message: errorMessage(err, '请求失败') }
      if (Number.isFinite(rawCode) && rawCode > 0) error.statusCode = rawCode
      if (typeof errRec.code === 'string' && errRec.code) error.code = errRec.code
      const respCode = Number(respRec.statusCode ?? rawCode)
      const respStatus = Number(respRec.status ?? respCode)
      return JSON.stringify({
        ok: false,
        error,
        resp: {
          statusCode: Number.isFinite(respCode) && respCode > 0 ? respCode : undefined,
          status: Number.isFinite(respStatus) && respStatus > 0 ? respStatus : undefined,
        },
      })
    }
    const respRec = asRecord(resp)
    const body = respRec && 'body' in respRec ? respRec.body : parsed
    const statusCode = Number(respRec.statusCode || 0)
    const status = Number(respRec.status ?? statusCode) || statusCode
    return JSON.stringify({
      ok: true,
      resp: { body, statusCode, status, headers: asRecord(respRec.headers) },
    })
  } catch (e) {
    return JSON.stringify({
      ok: false,
      error: { message: errorMessage(e, '请求响应无法序列化') },
      resp: {},
    })
  }
}

/** @param {string} op @param {string} alg @param {string} specJson */
function computeDigest(op, alg, specJson) {
  const spec = asRecord(JSON.parse(specJson))
  const chunks = Array.isArray(spec.chunks) ? spec.chunks : []
  const hasher =
    op === 'hmac'
      ? crypto.createHmac(String(alg), Buffer.from(String(spec.key || ''), 'base64'))
      : crypto.createHash(String(alg))
  for (const chunk of chunks) hasher.update(Buffer.from(String(chunk || ''), 'base64'))
  return hasher.digest().toString('base64')
}

/** @param {string} value */
function parseUrlSpec(value) {
  const spec = asRecord(JSON.parse(value))
  const input = String(spec.input || '')
  const baseRaw = typeof spec.base === 'string' && spec.base ? spec.base : undefined
  const parsed = baseRaw ? new URL(input, baseRaw) : new URL(input)
  return JSON.stringify({
    ok: true,
    data: {
      href: parsed.href,
      protocol: parsed.protocol,
      username: parsed.username,
      password: parsed.password,
      host: parsed.host,
      hostname: parsed.hostname,
      port: parsed.port,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
      origin: parsed.origin,
    },
  })
}

/**
 * @typedef {{
 *   platforms: string[],
 *   sources: Record<string, unknown>,
 *   call: (source: string, action: string, info: Record<string, unknown>) => Promise<{ ok: boolean, data?: unknown, msg?: string }>
 * }} BuiltEngine
 */

/**
 * @param {string} script
 * @param {string} [filename]
 * @param {StartRequest} [startRequest]
 * @returns {BuiltEngine}
 */
function buildEngine(script, filename = 'lx-engine.js', startRequest) {
  if (typeof startRequest !== 'function') throw new TypeError('缺少网络请求实现')
  const requestFn = startRequest
  /** @type {Record<string, unknown>} */
  const sources = {}
  let hasRequestHandler = false
  /** @type {Map<string, () => void>} */
  const timers = new Map()
  /** @type {Map<string, () => void>} */
  const cancellers = new Map()
  /** @type {Map<number, (result: { ok: boolean, data?: unknown, msg?: string }) => void>} */
  const pendingCalls = new Map()
  let callSeq = 0
  /** @type {((op: string, a: string, b: string) => string) | null} */
  let dispatch = null

  /** @param {string} token @param {string} envelope */
  const deliver = (token, envelope) => {
    if (!dispatch) return
    try {
      dispatch('requestResult', token, envelope)
    } catch {}
  }

  /**
   * 宿主侧能力门面：只接收原始值、永不 throw，返回 JSON 字符串。
   * @param {string} op
   * @param {string} a
   * @param {string} b
   * @returns {string}
   */
  function invoke(op, a, b) {
    try {
      switch (op) {
        case 'on':
          if (a === 'request') hasRequestHandler = b === '1'
          return '{"ok":true}'
        case 'send': {
          if (a === 'inited') {
            const parsed = JSON.parse(b)
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              Object.assign(sources, /** @type {Record<string, unknown>} */ (parsed))
            }
          }
          return '{"ok":true}'
        }
        case 'setTimer': {
          const id = String(a)
          const spec = asRecord(JSON.parse(b))
          const rawDelay = Number(spec.delay)
          const delay = Number.isFinite(rawDelay) ? Math.max(0, Math.min(2147483647, Math.floor(rawDelay))) : 0
          const repeat = spec.repeat === true
          /** @type {NodeJS.Timeout} */
          let handle
          const fire = () => {
            if (!dispatch) return
            try {
              dispatch('timer', id, '')
            } catch {}
          }
          handle = repeat ? setInterval(fire, delay) : setTimeout(fire, delay)
          timers.set(id, () => {
            if (repeat) clearInterval(handle)
            else clearTimeout(handle)
          })
          return '{"ok":true}'
        }
        case 'clearTimer': {
          const entry = timers.get(a)
          if (entry) {
            timers.delete(a)
            entry()
          }
          return '{"ok":true}'
        }
        case 'request': {
          const token = String(a)
          let payload
          try {
            payload = asRecord(JSON.parse(b))
          } catch {
            deliver(token, JSON.stringify({ ok: false, error: { message: '请求参数无法解析' }, resp: {} }))
            return '{"ok":true}'
          }
          const url = String(payload.url || '')
          const headers = asRecord(payload.headers)
          /** @type {SandboxRequestOptions} */
          const options = {
            method: typeof payload.method === 'string' ? payload.method : 'GET',
            headers: sanitizeHeaders(headers),
          }
          if (payload.body !== undefined) options.body = reviveRequestBody(payload.body)
          if (payload.form && typeof payload.form === 'object' && !Array.isArray(payload.form)) {
            /** @type {Record<string, string>} */
            const form = {}
            for (const [key, value] of Object.entries(asRecord(payload.form))) {
              if (value !== undefined && value !== null) form[key] = String(value)
            }
            options.form = form
          }
          const timeout = Number(payload.timeout)
          if (Number.isFinite(timeout) && timeout > 0) options.timeout = timeout
          let settled = false
          /** @type {(() => void) | null} */
          let cancel = null
          try {
            cancel = requestFn(url, options, (err, resp, parsed) => {
              cancellers.delete(token)
              if (settled) return
              settled = true
              deliver(token, buildResponseEnvelope(err, resp, parsed))
            })
          } catch (err) {
            settled = true
            deliver(token, buildResponseEnvelope(err instanceof Error ? err : new Error(String(err)), {}, undefined))
            return '{"ok":true}'
          }
          if (!settled && typeof cancel === 'function') cancellers.set(token, cancel)
          return '{"ok":true}'
        }
        case 'cancelRequest': {
          const cancel = cancellers.get(a)
          if (cancel) {
            cancellers.delete(a)
            try {
              cancel()
            } catch {}
          }
          return '{"ok":true}'
        }
        case 'randomBytes': {
          const raw = Number(a)
          const size = Number.isFinite(raw) ? Math.max(0, Math.min(1048576, Math.floor(raw))) : 0
          return JSON.stringify({ ok: true, data: crypto.randomBytes(size).toString('base64') })
        }
        case 'hash':
        case 'hmac':
          return JSON.stringify({ ok: true, data: computeDigest(op, a, b) })
        case 'md5':
          return JSON.stringify({ ok: true, data: crypto.createHash('md5').update(a, 'utf8').digest('hex') })
        case 'aesEncrypt': {
          const spec = asRecord(JSON.parse(b))
          const mode = String(a)
          const data = Buffer.from(String(spec.data || ''), 'base64')
          const key = Buffer.from(String(spec.key || ''), 'base64')
          const iv = spec.iv === null || spec.iv === undefined ? null : Buffer.from(String(spec.iv), 'base64')
          const cipher = crypto.createCipheriv(mode, key, iv)
          return JSON.stringify({
            ok: true,
            data: Buffer.concat([cipher.update(data), cipher.final()]).toString('base64'),
          })
        }
        case 'rsaEncrypt': {
          const spec = asRecord(JSON.parse(b))
          const data = Buffer.from(String(spec.data || ''), 'base64')
          const out = crypto.publicEncrypt(
            { key: String(spec.key || ''), padding: crypto.constants.RSA_NO_PADDING },
            data,
          )
          return JSON.stringify({ ok: true, data: out.toString('base64') })
        }
        case 'inflate':
        case 'deflate': {
          const input = Buffer.from(String(a), 'base64')
          const out = op === 'inflate' ? zlib.inflateSync(input) : zlib.deflateSync(input)
          return JSON.stringify({ ok: true, data: out.toString('base64') })
        }
        case 'url':
          return parseUrlSpec(a)
        case 'callResult': {
          const id = Number(a)
          const resolve = pendingCalls.get(id)
          if (!resolve) return '{"ok":true}'
          pendingCalls.delete(id)
          let env = null
          try {
            env = JSON.parse(b)
          } catch {
            env = null
          }
          const rec = asRecord(env)
          if (rec.ok === true) resolve({ ok: true, data: rec.data })
          else resolve({ ok: false, msg: typeof rec.msg === 'string' ? rec.msg : '音源调用失败' })
          return '{"ok":true}'
        }
        default:
          return JSON.stringify({ ok: false, error: { message: '未知宿主操作' } })
      }
    } catch (err) {
      return JSON.stringify({ ok: false, error: { message: errorMessage(err, '宿主操作失败') } })
    }
  }

  /** 失败时回收宿主侧定时器/在途请求，避免测试或重试场景下泄漏。 */
  const cleanup = () => {
    for (const clear of timers.values()) {
      try {
        clear()
      } catch {}
    }
    timers.clear()
    for (const cancel of cancellers.values()) {
      try {
        cancel()
      } catch {}
    }
    cancellers.clear()
  }

  const context = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } })
  try {
    const head = script.slice(0, 800)
    /** @type {Record<string, string>} */
    const info = {}
    for (const key of ['name', 'description', 'version', 'author', 'homepage']) {
      const m = head.match(new RegExp('@' + key + '\\s+(.+)'))
      info[key] = m ? m[1].trim() : ''
    }
    info.rawScript = script
    const factory = vm.runInContext(BOOTSTRAP_FACTORY_SRC, context, {
      timeout: 5000,
      filename: 'lx-bootstrap.js',
    })
    if (typeof factory !== 'function') throw new Error('沙箱引导初始化失败')
    dispatch = factory(invoke, JSON.stringify(info))
    if (typeof dispatch !== 'function') throw new Error('沙箱引导初始化失败')
    vm.runInContext(script, context, { timeout: 25000, filename })
  } catch (err) {
    cleanup()
    throw err
  }

  if (!hasRequestHandler) {
    cleanup()
    throw new Error('音源脚本未注册 request 处理器')
  }
  const available = Object.keys(sources)
  if (!available.length) {
    cleanup()
    throw new Error('音源脚本未声明任何可用平台')
  }

  return {
    platforms: available.filter((k) => k !== 'local'),
    sources,
    /**
     * @param {string} source
     * @param {string} action
     * @param {Record<string, unknown>} callInfo
     */
    call(source, action, callInfo) {
      return new Promise((resolve) => {
        const id = ++callSeq
        pendingCalls.set(id, resolve)
        try {
          if (!dispatch) throw new Error('音源引擎尚未初始化')
          const payload = JSON.stringify({ source, action, info: callInfo || {} })
          dispatch('call', String(id), payload)
        } catch (err) {
          pendingCalls.delete(id)
          resolve({ ok: false, msg: errorMessage(err, '音源调用失败') })
        }
      })
    },
  }
}

module.exports = { buildEngine, buildResponseEnvelope }