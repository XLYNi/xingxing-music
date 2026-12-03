/*
 * CSP 唯一事实来源。- Electron 主进程用 buildCsp(isDev) 注入响应头；- Vite 用 injectCsp 把同一份策略写进 index.html 的 meta；-
 * 测试直接比较注入结果与 buildCsp(false)，不再维护两份手写字符串。
 */
const CSP_PLACEHOLDER = '__XINGXING_CSP__'
const { QISHUI_CDN_SUFFIXES } = require('./cdn-domains.cjs')

// 与 Referer 改写共用同一份域名清单；CSP 统一用 https 通配。
const QISHUI_CDN_CSP = QISHUI_CDN_SUFFIXES.map((s) => `https://*.${s}`).join(' ')

// 落雪酷我 320k/flac 的 kwstream 代理是固定 origin，不跟随 CDN 域名变化。
// 允许部署时用环境变量替换；只接受纯 origin，避免把任意路径/通配写进 CSP。
function kwstreamOrigin() {
  const fallback = 'http://175.27.166.236:8928'
  const raw = String(process.env.XINGXING_KWSTREAM_ORIGIN || '').trim()
  if (!raw) return fallback
  try {
    const u = new URL(raw)
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.pathname !== '/') {
      return fallback
    }
    return u.origin
  } catch (_) {
    return fallback
  }
}

/** @param {boolean} isDev */
function buildCsp(isDev) {
  return (
    "default-src 'self'; " +
    // 生产不允许内联脚本；dev 只有 Vite React Refresh preamble 需要，随 isDev 放开
    "script-src 'self'" +
    (isDev ? " 'unsafe-inline'" : '') +
    '; ' +
    "style-src 'self' 'unsafe-inline'; " +
    // 封面只允许已知音乐 CDN；不再放行任意 http(s)/file:。
    // 本地壁纸走 wall-asset:/wall-project:，本地封面/音频走 local-audio: 或 data:。
    "img-src 'self' data: blob: local-audio: wall-asset: wall-project: " +
    'https://*.qq.com https://*.qpic.cn https://*.gtimg.cn ' +
    'https://*.126.net https://*.163.com ' +
    'https://*.kuwo.cn https://*.kugou.com https://*.migu.cn https://*.douyin.com ' +
    QISHUI_CDN_CSP +
    '; ' +
    // media-src 不再放行任意 http/https，只允许已知音源/CDN 域名。
    // QQ vkey 的 sip 是 http://aqqmusic.tc.qq.com，故 qq.com 同时保留 http 与 https。
    "media-src 'self' data: blob: local-audio: wall-asset: wall-project: " +
    'http://*.qq.com https://*.qq.com ' +
    'http://*.126.net https://*.126.net https://*.163.com ' +
    // 落雪聚合的酷我源仍会下发 http CDN（car-er.kuwo.cn）和 320k/flac 的
    // kwstream 代理（固定 IP:8928）；只放行这两类已知媒体地址，不放开任意 http。
    'http://*.kuwo.cn https://*.kuwo.cn ' +
    kwstreamOrigin() +
    ' ' +
    'https://*.kugou.com http://*.kugou.com https://*.migu.cn https://*.douyin.com ' +
    'https://*.bilivideo.com ' +
    QISHUI_CDN_CSP +
    '; ' +
    // 渲染层不直接 fetch 外网：音源请求都在主进程走 IPC，封面/音频由 img/media 拉取。
    // 因此 connect-src 只留自身 origin；dev 额外放行 Vite HMR 的本地 ws。
    "connect-src 'self'" +
    (isDev ? ' ws://127.0.0.1:5173 ws://localhost:5173' : '') +
    '; ' +
    "font-src 'self' data:; " +
    // Web 壁纸只允许嵌 wall-project: 这一种自定义工程页；frame 内部另有自己的严格 CSP。
    "object-src 'none'; base-uri 'self'; frame-src wall-project:; worker-src 'self' blob:"
  )
}

/** @param {string} html @param {boolean} isDev */
function injectCsp(html, isDev) {
  const policy = buildCsp(isDev)
  if (!String(html).includes(CSP_PLACEHOLDER)) {
    throw new Error('index.html 缺少 CSP 占位符 ' + CSP_PLACEHOLDER)
  }
  return String(html).split(CSP_PLACEHOLDER).join(policy)
}

module.exports = { CSP_PLACEHOLDER, buildCsp, injectCsp }
