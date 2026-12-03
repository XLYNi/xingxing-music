/* SSRF 防线：封面代理与下载共用。主机名字面校验 + 建连前 DNS 解析校验，并把这次解析结果直接交给 socket 使用，避免“校验的公网、连的内网”。 */
const dns = require('dns')

/** @param {number} a @param {number} b @param {number} c */
const isPrivateV4 = (a, b, c) => {
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 192 && b === 0 && c === 0) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  return false
}
/** @param {string} hostname */
const isPrivateHost = (hostname) => {
  const h = String(hostname || '')
    .toLowerCase()
    .trim()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal'))
    return true
  // IPv6：回环、链路本地、ULA、组播，以及 ::ffff: 包裹的 IPv4。
  // 对字面 IPv6 一律拒绝：音乐 CDN 不会用 IP 字面地址，宁可误杀也不留解析变体绕过。
  if (h.includes(':')) return true
  // 十进制/十六进制整体写法（2130706433 / 0x7f000001）会被 DNS 解析成内网地址
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/.test(h)) return true
  // 127.1、0177.0.0.1、1.2.3、带前导零的段：所有“全数字点分”都按 IP 字面处理并拒绝。
  // 公网 CDN 主机名必含字母，这样不会误伤正常封面 URL。
  const parts = h.split('.')
  if (parts.length >= 1 && parts.length <= 4 && parts.every((p) => /^\d{1,3}$/.test(p))) return true
  return false
}

/** @param {string} addr */
function isPrivateAddress(addr) {
  const raw = String(addr || '')
  // 一律拒绝 IPv6 字面地址（与 isPrivateHost 保持同一策略）
  if (!raw || raw.includes(':')) return true
  const p = raw.split('.')
  if (p.length !== 4 || !p.every((x) => /^\d{1,3}$/.test(x))) return true
  const n = p.map(Number)
  if (n.some((x) => x > 255)) return true
  return isPrivateV4(n[0], n[1], n[2]) || n[0] >= 224
}

/**
 * @param {string} hostname
 * @param {number | import('dns').LookupOptions | ((err: NodeJS.ErrnoException | null, address: string | import('dns').LookupAddress[], family?: number) => void)} [options]
 * @param {(err: NodeJS.ErrnoException | null, address: string | import('dns').LookupAddress[], family?: number) => void} [callback]
 */
function safeLookup(hostname, options, callback) {
  const done = typeof options === 'function' ? options : callback
  if (!done) throw new TypeError('safeLookup 需要回调')
  const opts = typeof options === 'object' && options ? options : {}
  const wantAll = opts.all === true
  const requestedFamily =
    typeof options === 'number' ? options : 'family' in opts ? Number(opts.family) || 0 : 0
  dns.promises
    .lookup(hostname, { all: true, family: 0 })
    .then((addrs) => {
      if (!addrs.length) return done(new Error('DNS 无结果'), wantAll ? [] : '', 0)
      // 只允许连接 IPv4：本机/容器网络常见双栈 CDN，IPv6 字面地址一律不碰
      // 有 IPv4 就挑 IPv4，纯 IPv6 主机直接拒绝，避免绕过内网校验。
      if (requestedFamily === 6) return done(new Error('不连接 IPv6 地址'), wantAll ? [] : '', 0)
      // 任一 IPv4 解析结果落在内网就整体拒绝，防止 DNS 轮询混入内网地址。
      if (addrs.some((a) => a.family === 4 && isPrivateAddress(a.address))) {
        return done(new Error('拒绝解析到内网地址'), wantAll ? [] : '', 0)
      }
      const v4 = addrs.filter((a) => a.family === 4)
      if (!v4.length) return done(new Error('DNS 无 IPv4 结果'), wantAll ? [] : '', 0)
      // dns.lookup 的 all:true 形态回数组，默认形态回 address/family，两种都要兼容。
      if (wantAll) return done(null, v4)
      done(null, v4[0].address, 4)
    })
    .catch((err) => {
      done(
        err instanceof Error ? /** @type {NodeJS.ErrnoException} */ (err) : new Error(String(err)),
        wantAll ? [] : '',
        0,
      )
    })
}

module.exports = { isPrivateHost, isPrivateAddress, safeLookup }
