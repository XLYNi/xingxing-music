/*
 * 主进程出站 HTTP(S) 的统一安全边界。
 *
 * 渲染层、自定义音源和第三方接口都可能把 URL 递进主进程；只校验字面 hostname
 * 不足以挡住 DNS 解析到内网、IPv4-mapped IPv6、重定向跳转和带凭据 URL。
 * 这里在每次请求（包括每一跳重定向）前解析并固定一个公网地址，再交给 http(s).request。
 */
const dns = require('dns')
const net = require('net')

/** @type {Array<[string, number]>} */
const PRIVATE_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
]

/** @param {string} ip @returns {number | null} */
function ipv4ToInt(ip) {
  const parts = String(ip).split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]
}

/** @param {string} ip */
function isPrivateV4(ip) {
  const n = ipv4ToInt(ip)
  if (n === null) return true
  return PRIVATE_V4.some(([base, bits]) => {
    const b = ipv4ToInt(base)
    if (b === null) return false
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
    return (n & mask) === (b & mask)
  })
}

/** @param {string} ip */
function isPrivateV6(ip) {
  const raw = String(ip).toLowerCase().split('%')[0]
  if (raw === '::' || raw === '::1') return true
  if (raw.startsWith('::ffff:')) {
    const mapped = raw.slice(7)
    if (net.isIP(mapped) === 4) return isPrivateV4(mapped)
    const hex = mapped.split(':')
    if (hex.length === 2) {
      const hi = parseInt(hex[0], 16)
      const lo = parseInt(hex[1], 16)
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const v4 = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
        return isPrivateV4(v4)
      }
    }
  }
  if (raw.startsWith('fc') || raw.startsWith('fd')) return true // fc00::/7
  if (/^fe[89ab]/.test(raw)) return true // fe80::/10
  if (raw.startsWith('ff')) return true // multicast
  if (raw.startsWith('2001:db8')) return true // documentation
  return false
}

/** @param {string} ip */
function isPrivateAddress(ip) {
  const version = net.isIP(String(ip))
  if (version === 4) return isPrivateV4(ip)
  if (version === 6) return isPrivateV6(ip)
  return true
}

/** @param {unknown} hostname */
function normalizeHostname(hostname) {
  return String(hostname || '')
    .trim()
    .replace(/\.$/, '')
    .toLowerCase()
}

/** @param {unknown} hostname */
function isBlockedHostname(hostname) {
  const host = normalizeHostname(hostname)
  if (!host) return true
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) return true
  return false
}

/** @param {string} hostname */
function isPrivateMediaHost(hostname) {
  if (isBlockedHostname(hostname)) return true
  if (net.isIP(hostname)) return isPrivateAddress(hostname)
  return false
}

/**
 * 校验并解析一个远端 URL。
 * 返回固定解析地址，调用方应把该地址通过 request 的 lookup 传给底层连接，
 * 避免“校验后用域名再解析一次”的 DNS rebinding 窗口。
 * @param {string} rawUrl
 * @param {{ allowHttp?: boolean, allowPorts?: number[] }} [options]
 * @returns {Promise<{ url: URL, hostname: string, address: string, family: number }>}
 */
async function resolveSafeRemoteUrl(rawUrl, { allowHttp = true, allowPorts = [80, 443] } = {}) {
  let url
  try {
    url = new URL(String(rawUrl || ''))
  } catch {
    throw new Error('远端地址格式无效')
  }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw new Error('只允许 HTTP(S) 远端地址')
  }
  if (url.username || url.password) throw new Error('远端地址不能包含账号密码')
  if (!allowPorts.includes(Number(url.port || (url.protocol === 'https:' ? 443 : 80)))) {
    throw new Error('远端端口不在允许范围')
  }
  const hostname = normalizeHostname(url.hostname)
  if (isBlockedHostname(hostname)) throw new Error('拒绝访问本机或内网地址')
  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw new Error('拒绝访问内网地址')
    return { url, hostname, address: hostname, family: net.isIP(hostname) }
  }
  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true })
  if (!records.length) throw new Error('无法解析远端地址')
  if (records.some((r) => isPrivateAddress(r.address))) throw new Error('远端地址解析到内网')
  return { url, hostname, address: records[0].address, family: records[0].family }
}

/**
 * @param {string} address
 * @param {number} family
 * @returns {(hostname: string, options: unknown, callback?: (err: NodeJS.ErrnoException | null, address: string, family: number) => void) => void}
 */
function pinnedLookup(address, family) {
  return (_hostname, _options, callback) => {
    const cb = typeof _options === 'function' ? _options : callback
    if (typeof cb !== 'function') throw new Error('缺少 DNS 回调')
    cb(null, address, family)
  }
}

module.exports = {
  isPrivateAddress,
  isPrivateMediaHost,
  normalizeHostname,
  resolveSafeRemoteUrl,
  pinnedLookup,
}
