/*
 * 汽水/字节 CDN 域名唯一清单：CSP、Referer 改写、封面/下载共用。
 * 新增域名只改这里，避免 CSP 放行了但 Referer 没放（或反过来）导致的 403/无声。
 */
const QISHUI_CDN_SUFFIXES = [
  '365yg.com',
  'douyinpic.com',
  'byteimg.com',
  'bytedance.com',
  'ixigua.com',
  'snssdk.com',
  'zijieapi.com',
  'amemv.com',
  'bdcgslb.com',
  'smtcdns.com',
  'volccdn.com',
  'volces.com',
  'douyinvod.com',
  'bytecdn.cn',
  'pstatp.com',
]

/** @param {unknown} hostname @param {string[]} suffixes */
function hostMatches(hostname, suffixes) {
  const h = String(hostname || '').toLowerCase()
  return suffixes.some((s) => h === s || h.endsWith('.' + s))
}

module.exports = { QISHUI_CDN_SUFFIXES, hostMatches }
