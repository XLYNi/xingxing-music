/*
 * 引擎更新检查：只读远端元数据，不保存、不下载、不替换、不执行新脚本。
 * - CCNET：GitHub 提交定位最新版本，经 jsDelivr 读取同一 commit 的 CCNET.js，读文件头版本并算 SHA-256。
 * - 星海：解析下载中心的「标准版」段落，拿版本和直链；有新版本才把脚本读进内存算哈希。
 * 检查结果只返回版本、哈希和下载地址；是否手动下载替换由用户决定，客户端不自动安装。
 */
const { getPrimaryEngine, getSecondaryEngine } = require('./engines.cjs')
const { isAllowedEngineHost } = require('./host-allowlist.cjs')
const CCNET_REPO = 'chao921125/document'
const CCNET_PATH = 'Source/lxmusic/CCNET.js'
const CCNET_PAGE = `https://github.com/${CCNET_REPO}/blob/main/${CCNET_PATH}`
const CCNET_COMMITS_API = `https://api.github.com/repos/${CCNET_REPO}/commits?path=${CCNET_PATH}&per_page=1`
const CCNET_CDN = /** @type {(ref: string) => string} */ ((ref) => `https://cdn.jsdelivr.net/gh/${CCNET_REPO}@${ref}/${CCNET_PATH}`)
const XINGHAI_VERS_URL = 'https://zrcdy.dpdns.org/lx/vers.php'
const GITHUB_HEADERS = {
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
}

/** @typedef {(url: string, options?: Record<string, unknown>) => Promise<{ body: unknown }>} RequestAsync */
/** @typedef {{ id: string, label: string, version?: string, sha256?: string, allowedHosts?: string[], enabled?: boolean }} UpdateEngine */
/** @typedef {{ sha?: string, commit?: { author?: { date?: string } } }} GithubCommit */
/** @typedef {{ timeout?: number, label?: string, headers?: Record<string, string> }} JsonOptions */

/** @param {unknown} err */
function shortError(err) {
  return String(err instanceof Error ? err.message : err || '未知错误').slice(0, 180)
}

/** @param {unknown} value */
function normalizeVersion(value) {
  return String(value || '')
    .trim()
    .replace(/^v/i, '')
}

/**
 * 只比较数字段；3.2.22 > 3.2.9，3.7.0 > 3.6.1。预发布后缀不计入。
 * @param {unknown} a
 * @param {unknown} b
*/
function compareVersions(a, b) {
  const parse = /** @type {(value: unknown) => number[]} */ ((value) =>
    normalizeVersion(value)
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map((n) => Number(n)))
  const left = parse(a)
  const right = parse(b)
  const len = Math.max(left.length, right.length)
  for (let i = 0; i < len; i += 1) {
    const l = left[i] || 0
    const r = right[i] || 0
    if (l > r) return 1
    if (l < r) return -1
  }
  return 0
}

/**
 * @param {string} text
 */
function parseCcnetMeta(text) {
  const source = String(text || '')
  const version = source.match(/@version\s+([^\s*]+)/i)?.[1]
  const name = source.match(/@name\s+([^\n*]+)/i)?.[1]?.trim()
  const build = source.match(/build:\s*([0-9.]+)/i)?.[1]
  const sources = source.match(/"sources"\s*:\s*(\d+)/i)?.[1]
  if (!version) throw new Error('CCNET 文件头缺少 @version')
  return {
    name: name || 'CCNET',
    version: normalizeVersion(version),
    build,
    sources: sources ? Number(sources) : null,
  }
}

/**
 * @param {unknown} value
 */
function decodeHtml(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

/** 星海页面有多个产品段落；必须取「标准版」里的第一张表，不能拿 MusicFree 的版本。
 * @param {string} html
*/
function parseXinghaiVersPage(html) {
  const source = String(html || '')
  const marker = /<div[^>]*class="[^"]*\bsub-block-title\b[^"]*"[^>]*>\s*标准版\s*<\/div>/i.exec(source)
  if (!marker) throw new Error('星海页面缺少“标准版”段落')
  const block = source.slice(marker.index, marker.index + 12000)
  const version = block.match(/正式版本\s*-\s*v?([0-9][0-9A-Za-z._-]*)/i)?.[1]
  if (!version) throw new Error('星海标准版缺少版本号')
  const row = block.match(
    /<td>\s*([^<]+?\.js)\s*<\/td>\s*<td>\s*v?([^<]+?)\s*<\/td>\s*<td>\s*([^<]+?)\s*<\/td>[\s\S]*?href="([^"]+)"/i,
  )
  if (!row) throw new Error('星海标准版缺少下载行')
  return {
    version: normalizeVersion(version),
    fileName: row[1].trim(),
    updatedAt: row[3].trim(),
    downloadUrl: decodeHtml(row[4]),
  }
}

/**
 * @param {Buffer} buf
 */
function sha256(buf) {
  return require('crypto').createHash('sha256').update(buf).digest('hex')
}

/**
 * @param {unknown} body
 * @param {unknown} label
 * @returns {Record<string, unknown>}
 */
function parseGithubBody(body, label) {
  if (!body || typeof body !== 'object') throw new Error(`${String(label)} 返回格式不正确`)
  return /** @type {Record<string, unknown>} */ (body)
}

/**
 * @param {string} url
 * @param {RequestAsync} requestAsync
 * @param {JsonOptions} [options]
 * @returns {Promise<unknown>}
 */
async function getJson(url, requestAsync, options = {}) {
  const { body } = await requestAsync(url, {
    timeout: options.timeout || 20000,
    headers: { ...GITHUB_HEADERS, ...(options.headers || {}) },
  })
  if (typeof body === 'string') {
    try {
      return JSON.parse(body)
    } catch {
      throw new Error(`${options.label || '接口'} 返回的不是 JSON`)
    }
  }
  return parseGithubBody(body, options.label || '接口')
}

/**
 * @param {RequestAsync} requestAsync
 * @param {UpdateEngine} engine
 */
async function checkCcnet(requestAsync, engine) {
  const commits = await getJson(CCNET_COMMITS_API, requestAsync, { label: 'CCNET 提交信息' })
  const list = Array.isArray(commits) ? /** @type {GithubCommit[]} */ (commits) : []
  const latestCommit = list[0]
  if (!latestCommit?.sha) throw new Error('CCNET 提交信息缺少 sha')
  const cdnUrl = CCNET_CDN(latestCommit.sha)
  const { body: scriptBody } = await requestAsync(cdnUrl, {
    timeout: 15000,
    headers: { accept: 'application/javascript, text/javascript, */*' },
  })
  if (typeof scriptBody !== 'string' || !scriptBody.trim()) throw new Error('CCNET 文件内容为空')
  const buf = Buffer.from(scriptBody, 'utf8')
  const meta = parseCcnetMeta(scriptBody)
  const latestSha256 = sha256(buf)
  const currentVersion = normalizeVersion(engine.version)
  const updateAvailable = compareVersions(meta.version, currentVersion) > 0
  const contentChanged = latestSha256 !== String(engine.sha256 || '').toLowerCase()
  return {
    id: 'ccnet',
    ok: true,
    label: engine.label,
    currentVersion,
    currentSha256: engine.sha256,
    latestVersion: meta.version,
    latestBuild: meta.build,
    latestSize: buf.length,
    latestSha256,
    updateAvailable,
    contentChanged,
    sourceUrl: CCNET_PAGE,
    downloadUrl: cdnUrl,
    latestCommit: latestCommit.sha.slice(0, 8),
    latestCommitDate: latestCommit.commit?.author?.date || null,
    detail: `${meta.sources ? `${meta.sources} 路源` : '远端文件'}${contentChanged ? ' · 内容与本地不同' : ''}`,
  }
}

/**
 * @param {RequestAsync} requestAsync
 * @param {UpdateEngine} engine
 */
async function checkXinghai(requestAsync, engine) {
  const { body } = await requestAsync(XINGHAI_VERS_URL, {
    timeout: 15000,
    headers: { accept: 'text/html, application/xhtml+xml' },
  })
  const html = typeof body === 'string' ? body : ''
  const meta = parseXinghaiVersPage(html)
  const currentVersion = normalizeVersion(engine.version)
  const updateAvailable = compareVersions(meta.version, currentVersion) > 0
  let latestSha256 = null
  if (updateAvailable) {
    const parsed = new URL(meta.downloadUrl)
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      !isAllowedEngineHost(parsed.hostname, engine.allowedHosts || [])
    ) {
      throw new Error('星海新版本下载地址不在允许的源站列表内')
    }
    const { body: scriptBody } = await requestAsync(meta.downloadUrl, {
      timeout: 20000,
      headers: { accept: 'application/javascript, text/javascript, */*' },
    })
    if (typeof scriptBody === 'string' && scriptBody.trim())
      latestSha256 = sha256(Buffer.from(scriptBody, 'utf8'))
  }
  return {
    id: 'xinghai',
    ok: true,
    label: engine.label,
    currentVersion,
    currentSha256: engine.sha256,
    latestVersion: meta.version,
    latestSize: null,
    latestSha256,
    updateAvailable,
    contentChanged: false,
    sourceUrl: XINGHAI_VERS_URL,
    downloadUrl: meta.downloadUrl,
    detail: `${meta.fileName} · ${meta.updatedAt}`,
  }
}

/**
 * @param {{ requestAsync: RequestAsync }} p0
 */
async function checkLxUpdates({ requestAsync }) {
  const primary = getPrimaryEngine()
  if (!primary) throw new Error('主引擎配置缺失')
  const secondary = getSecondaryEngine()
  /** @type {Array<{ id: string, label: string, run: () => Promise<object> }>} */
  const tasks = [{ id: primary.id, label: primary.label, run: () => checkCcnet(requestAsync, primary) }]
  if (secondary?.enabled) {
    tasks.push({ id: secondary.id, label: secondary.label, run: () => checkXinghai(requestAsync, secondary) })
  }
  const results = await Promise.all(
    tasks.map(async (task) => {
      try {
        return await task.run()
      } catch (err) {
        return { id: task.id, ok: false, label: task.label, error: shortError(err) }
      }
    }),
  )
  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    engines: results,
  }
}

module.exports = {
  compareVersions,
  parseCcnetMeta,
  parseXinghaiVersPage,
  checkLxUpdates,
}
