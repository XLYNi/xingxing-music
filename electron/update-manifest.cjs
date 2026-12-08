/* 版本清单：放在国内可直连的 Gitee raw 地址，整份文件只有几百字节。
   GitHub 直连不稳的网络里，启动提醒改读这份清单判断“有没有新版”；
   它不负责下载安装包，真正取包仍由用户选 GitHub 或夸克网盘。 */
const { net } = require('electron')
const { isPrivateHost } = require('./net/remote-guard.cjs')

/** 默认清单地址；仓库或分支不同时用 XINGXING_UPDATE_MANIFEST_URL 覆盖，不必改源码。 */
const DEFAULT_MANIFEST_URL = 'https://gitee.com/xlyni/xingxing-music/raw/main/latest.json'
/** 清单只有几百字节，8 秒还拿不到就按不可达处理，不拖住启动。 */
const MANIFEST_TIMEOUT_MS = 8000

/**
 * @typedef {{ version: string, notes: string }} UpdateManifest
 * @typedef {{ ok: boolean, hasUpdate?: boolean, version?: string, current?: string, notes?: string, msg?: string }} ManifestCheck
 * @typedef {(input: string, init: { cache: string, headers: Record<string, string>, signal: AbortSignal }) => Promise<{ ok: boolean, status: number, json: () => Promise<unknown> }>} FetchLike
 */

/**
 * 版本号比较：只按数字段，1.0.10 大于 1.0.9。
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareVersion(a, b) {
  const pa = String(a || '').split('.')
  const pb = String(b || '').split('.')
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const x = Number.parseInt(pa[i] || '0', 10) || 0
    const y = Number.parseInt(pb[i] || '0', 10) || 0
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

/**
 * 只接受公网 HTTPS、默认端口、不带凭据的地址；清单被替换等于能诱导用户装任意包，入口必须收紧。
 * @param {string} raw
 * @returns {string | null}
 */
function validateManifestUrl(raw) {
  let u
  try {
    u = new URL(String(raw || '').trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  if (isPrivateHost(u.hostname)) return null
  if (u.port && u.port !== '443') return null
  return u.href
}

/**
 * 校验并收敛清单字段：version 只认 1 / 1.2 / 1.2.3，notes 截断避免把整篇说明塞进弹窗。
 * @param {unknown} data
 * @returns {UpdateManifest}
 */
function parseManifest(data) {
  /** @type {Record<string, unknown>} */
  const obj = data && typeof data === 'object' ? /** @type {Record<string, unknown>} */ (data) : {}
  const version = typeof obj.version === 'string' ? obj.version.trim() : ''
  if (!/^\d+(\.\d+){0,2}$/.test(version)) throw new Error('版本清单缺少合法的 version')
  const notes = typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 400) : ''
  return { version, notes }
}

/**
 * 读并解析清单。fetchImpl 只在测试里注入，生产走 Electron 的 net.fetch（跟随系统代理）。
 * @param {{ url?: string, timeoutMs?: number, fetchImpl?: FetchLike }} [options]
 * @returns {Promise<UpdateManifest>}
 */
async function fetchManifest(options = {}) {
  const url = validateManifestUrl(
    options.url || process.env.XINGXING_UPDATE_MANIFEST_URL || DEFAULT_MANIFEST_URL,
  )
  if (!url) throw new Error('版本清单地址不合法')
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : MANIFEST_TIMEOUT_MS
  const doFetch = options.fetchImpl || /** @type {FetchLike} */ (net.fetch)
  const res = await doFetch(url, {
    cache: 'no-store',
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`版本清单 HTTP ${res.status}`)
  return parseManifest(await res.json())
}

/**
 * 启动提醒用：读清单并与当前版本比较。失败由调用方按“不可达”处理，不弹任何东西。
 * @param {string} currentVersion
 * @param {{ url?: string, timeoutMs?: number, fetchImpl?: FetchLike }} [options]
 * @returns {Promise<ManifestCheck>}
 */
async function checkManifestUpdate(currentVersion, options = {}) {
  const manifest = await fetchManifest(options)
  return {
    ok: true,
    hasUpdate: compareVersion(manifest.version, currentVersion) > 0,
    version: manifest.version,
    current: String(currentVersion || ''),
    notes: manifest.notes,
  }
}

module.exports = {
  DEFAULT_MANIFEST_URL,
  compareVersion,
  validateManifestUrl,
  parseManifest,
  fetchManifest,
  checkManifestUpdate,
}
