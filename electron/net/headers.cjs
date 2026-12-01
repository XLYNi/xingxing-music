/*
 * 主进程网络请求头策略：汽水 / 网易 / QQ 媒体 Referer 改写、主文档 CSP、权限默认拒绝。三件事都以 session.defaultSession 为作用域，集中在这里避免 main.cjs
 * 继续膨胀。
 */
const { session } = require('electron')
const { buildCsp } = require('./csp.cjs')

// 365yg.com / douyinpic.com 等字节 CDN 会校验 Referer：只放行 douyin 系来源，从应用页面（http://localhost:5173 或 file://）发起的
// audio/图片请求会因
// Referer 不匹配被 403，表现为 "Failed to load because no supported source was found"。
const QISHUI_CDN_SUFFIXES = [
  '365yg.com',
  'douyinpic.com',
  'byteimg.com',
  'bytedance.com',
  'ixigua.com',
  'snssdk.com',
  'zijieapi.com',
  'amemv.com',
]

// 必须按 hostname 后缀匹配：正则.test(整条 URL) 会让 365yg.com.evil.example 也命中，把 Referer 白送出去（也会误改无关第三方请求）。
function isQishuiCdn(url) {
  try {
    const h = new URL(url).hostname.toLowerCase()
    return QISHUI_CDN_SUFFIXES.some((s) => h === s || h.endsWith('.' + s))
  } catch {
    return false
  }
}

// 网易部分老 CDN（如 m8.music.126.net）只接受网易站内 Referer：从 localhost 页面直接请求会 403，Chromium 只报
// MEDIA_ERR_SRC_NOT_SUPPORTED，看起来像“解码失败”。QQ 的部分 CDN 也有同类校验，一并按官方来源改写。
const MEDIA_REFERER_RULES = [
  { suffixes: ['music.126.net', '126.net'], referer: 'https://music.163.com/' },
  {
    suffixes: ['aqqmusic.tc.qq.com', 'stream.qqmusic.qq.com', 'qqmusic.qq.com'],
    referer: 'https://y.qq.com/',
  },
]

function mediaRefererFor(url) {
  try {
    const h = new URL(url).hostname.toLowerCase()
    const rule = MEDIA_REFERER_RULES.find((r) =>
      r.suffixes.some((s) => h === s || h.endsWith('.' + s)),
    )
    return rule ? rule.referer : ''
  } catch {
    return ''
  }
}

function installRefererOverride() {
  const ses = session.defaultSession
  if (!ses) return
  ses.webRequest.onBeforeSendHeaders({ urls: ['https://*/*', 'http://*/*'] }, (details, callback) => {
    // 只处理真正会带图片/音频的请求类型。网页导航、脚本、字体等不应被
    // 换成抖音 Referer；范围越窄，越不会干扰无关第三方请求。
    const mediaLike = ['media', 'image', 'xhr', 'fetch'].includes(details.resourceType)
    if (mediaLike && isQishuiCdn(details.url)) {
      const headers = details.requestHeaders
      // 删除浏览器自动带上的 Origin / Referer，避免被 CDN 判为外部盗链
      for (const k of Object.keys(headers)) {
        const lk = k.toLowerCase()
        if (lk === 'referer' || lk === 'origin') delete headers[k]
      }
      headers['Referer'] = 'https://www.douyin.com/'
      callback({ requestHeaders: headers })
      return
    }
    const mediaReferer = mediaLike ? mediaRefererFor(details.url) : ''
    if (mediaReferer) {
      const headers = details.requestHeaders
      for (const k of Object.keys(headers)) {
        const lk = k.toLowerCase()
        if (lk === 'referer' || lk === 'origin') delete headers[k]
      }
      headers['Referer'] = mediaReferer
      callback({ requestHeaders: headers })
      return
    }
    callback({ requestHeaders: details.requestHeaders })
  })
}

// CSP 字符串本体在 csp.cjs：主进程响应头与 Vite 注入的 index.html meta 共用同一份。

function installCsp(isDev) {
  const policy = buildCsp(isDev)
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    // wall-project 的 HTML 在 wallpaper.cjs 里带自己的沙箱 CSP（禁止联网、只允许工程资源），不能拿主窗口的 CSP 覆盖它，否则 Web 壁纸内部的脚本/样式会被误杀。
    if (String(details.url || '').startsWith('wall-project:')) {
      return callback({ responseHeaders: details.responseHeaders })
    }
    // CSP 只注入主文档 HTML。对所有响应（CDN 音频/JSON/图片）都加头是无效开销，
    // 还可能干扰第三方响应。index.html 的 meta 也来自同一份 csp.cjs。
    const ct = String(
      ((details.responseHeaders &&
        (details.responseHeaders['content-type'] || details.responseHeaders['Content-Type'])) || [''])[0],
    )
    const isHtml = details.resourceType === 'mainFrame' || ct.includes('text/html')
    if (!isHtml) return callback({ responseHeaders: details.responseHeaders })
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        // media-src 必须同时放行 http / https：QQ 音乐 vkey 返回的 sip 是 http://aqqmusic.tc.qq.com，若只写 https 会覆盖 default-src
        // 导致所有 QQ 音频被 CSP 拦截（表现为全部无法播放）。
        // 这份策略与 index.html 的 meta 同源：都调用 csp.cjs 的 buildCsp，不再手写两份。
        'Content-Security-Policy': [policy],
      },
    })
  })
}

/*
 * 权限默认拒绝：这个播放器不需要摄像头/麦克风/定位/通知，任何页面（含远端音源）
 * 发起的权限请求一律不弹、不给。需要新增能力时在这里显式白名单，别放开默认。
 */
function installPermissionPolicy() {
  const ses = session.defaultSession
  if (!ses) return
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
}

module.exports = { isQishuiCdn, buildCsp, installRefererOverride, installCsp, installPermissionPolicy }
