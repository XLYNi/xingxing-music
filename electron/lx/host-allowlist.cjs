/* 引擎请求域名白名单：支持精确域名/IP，也支持 `*.example.com`。通配只匹配子域（example.com 本身也算），不允许裸 `*`。 */
/** @param {string} host @param {readonly string[] | string[]} allowedHosts */
function isAllowedEngineHost(host, allowedHosts) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '')
  if (!h) return false
  for (const raw of Array.isArray(allowedHosts) ? allowedHosts : []) {
    const entry = String(raw || '').toLowerCase().replace(/\.$/, '')
    if (!entry || entry === '*') continue
    if (entry.startsWith('*.')) {
      const base = entry.slice(2)
      if (h === base || h.endsWith('.' + base)) return true
    } else if (h === entry) {
      return true
    }
  }
  return false
}

module.exports = { isAllowedEngineHost }
