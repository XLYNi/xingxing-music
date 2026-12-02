/* SSRF 防线：封面代理与下载共用。主机名字面校验 + 建连前 DNS 解析校验，并把这次解析结果直接交给 socket 使用，避免“校验的公网、连的内网”。 */
const dns = require('dns')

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

function safeLookup(hostname, options, callback) {
  const opts = typeof options === 'number' ? { family: options } : options || {}
  dns.lookup(hostname, { all: true, family: 0 }, (err, addrs) => {
    if (err) return callback(err)
    if (!addrs || !addrs.length) return callback(new Error('DNS 无结果'))
    // 只允许连接 IPv4：本机/容器网络常见双栈 CDN，IPv6 字面地址一律不碰
    // 有 IPv4 就挑 IPv4，纯 IPv6 主机直接拒绝，避免绕过内网校验。
    if (opts.family === 6) return callback(new Error('不连接 IPv6 地址'))
    // 任一 IPv4 解析结果落在内网就整体拒绝，防止 DNS 轮询混入内网地址。
    if (addrs.some((a) => a.family === 4 && isPrivateAddress(a.address))) {
      return callback(new Error('拒绝解析到内网地址'))
    }
    const v4 = addrs.filter((a) => a.family === 4)
    if (!v4.length) return callback(new Error('DNS 无 IPv4 结果'))
    if (opts.all) callback(null, v4)
    else callback(null, v4[0].address, 4)
  })
}

module.exports = { isPrivateHost, isPrivateAddress, safeLookup }
