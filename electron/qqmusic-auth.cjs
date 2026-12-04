/* QQ 音乐登录态：Cookie 读取、uin/g_tk 解析与登录失效判定。 */
const { dataFile } = require('./data-path.cjs')
const secureStore = require('./secure-store.cjs')

const COOKIE_PATH = dataFile('qq-cookie.txt')
// 去掉 cachedCookie 死变量——Cookie 需在扫码登录后实时更新，本就每次读盘，缓存变量赋值后从未被读取，删除以保持代码清晰。
function getCookie() {
  try {
    const raw = secureStore.read(COOKIE_PATH).trim()
    return raw.replace(/^cookie\s*[:：]\s*/i, '').trim()
  } catch {
    return ''
  }
}

// 从 Cookie 解析真实 uin，并计算 g_tk，让扫码登录对取流链路真正生效
function cookieUin() {
  const m = /(?:^|;\s*)uin=(\d+)/.exec(getCookie())
  return m ? m[1] : '0'
}
function gtk() {
  const m = /(?:^|;\s*)p_skey=([^;]+)/.exec(getCookie())
  let hash = 5381
  if (m) for (const c of m[1]) hash += (hash << 5) + c.charCodeAt(0)
  return hash & 0x7fffffff
}

// QQ CGI 的登录态错误码并不统一；只有明确的凭据/登录错误才提示重新登录，网络超时、5xx 等失败必须让前端走重试，而不是把用户引到扫码页。
const QQ_AUTH_CODES = new Set([1000, 1001, 1040, -100, -1000])
/** @param {{ code?: unknown, msg?: string }} [body] */
function isQqAuthFailure(body = {}) {
  const code = Number(body?.code)
  return (
    QQ_AUTH_CODES.has(code) || /未登录|登录已?失效|请?登录|cookie|uin|auth/i.test(String(body?.msg || ''))
  )
}
module.exports = { getCookie, cookieUin, gtk, isQqAuthFailure }
