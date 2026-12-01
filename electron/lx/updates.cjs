/*
 * 引擎更新检查：只读远端元数据，不保存、不替换、不执行新脚本。- CCNET：GitHub 提交定位最新版本，经 jsDelivr 读取同一 commit 的 CCNET.js，读文件头版本并算 SHA-256。
 * - 星海：解析下载中心的「标准版」段落，拿版本和直链；有新版本才把脚本读进内存算哈希。检查结果只缓存候选；真正替换必须再走 applyUpdate 的显式确认、落盘校验、备份和自检。
 */
const fs = require('fs')
const path = require('path')
const {
  getPrimaryEngine,
  getSecondaryEngine,
  getEngineConfig,
  setEngineOverride,
  clearEngineOverride,
  getEngineOverride,
} = require('./engines.cjs')
const { isSha256 } = require('../lib/hash.cjs')
const { verifyEngineSignature } = require('./engine-signing.cjs')
const { isAllowedEngineHost } = require('./host-allowlist.cjs')
const CCNET_REPO = 'chao921125/document'
const CCNET_PATH = 'Source/lxmusic/CCNET.js'
const CCNET_PAGE = `https://github.com/${CCNET_REPO}/blob/main/${CCNET_PATH}`
const CCNET_COMMITS_API = `https://api.github.com/repos/${CCNET_REPO}/commits?path=${CCNET_PATH}&per_page=1`
const CCNET_CDN = (ref) => `https://cdn.jsdelivr.net/gh/${CCNET_REPO}@${ref}/${CCNET_PATH}`
const XINGHAI_VERS_URL = 'https://zrcdy.dpdns.org/lx/vers.php'
const GITHUB_HEADERS = {
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
}
const updateCandidates = new Map()

function parseScriptVersion(text) {
  const match = String(text || '').match(/@version\s+v?([0-9][0-9A-Za-z._-]*)/i)
  return match ? match[1] : null
}

function shortError(err) {
  return String((err && err.message) || err || '未知错误').slice(0, 180)
}

function normalizeVersion(value) {
  return String(value || '')
    .trim()
    .replace(/^v/i, '')
}

/** 只比较数字段；3.2.22 > 3.2.9，3.7.0 > 3.6.1。预发布后缀不计入。 */
function compareVersions(a, b) {
  const parse = (value) =>
    normalizeVersion(value)
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map((n) => Number(n))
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

function decodeHtml(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

/** 星海页面有多个产品段落；必须取「标准版」里的第一张表，不能拿 MusicFree 的版本。 */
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

function sha256(buf) {
  return require('crypto').createHash('sha256').update(buf).digest('hex')
}

function parseGithubBody(body, label) {
  if (!body || typeof body !== 'object') throw new Error(`${label} 返回格式不正确`)
  return body
}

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

async function checkCcnet(requestAsync, engine) {
  const commits = await getJson(CCNET_COMMITS_API, requestAsync, { label: 'CCNET 提交信息' })
  const latestCommit = Array.isArray(commits) ? commits[0] : null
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

async function checkLxUpdates({ requestAsync }) {
  const primary = getPrimaryEngine()
  const secondary = getSecondaryEngine()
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
  updateCandidates.clear()
  for (const result of results) {
    if (result.ok && result.updateAvailable && isSha256(result.latestSha256) && result.latestVersion) {
      updateCandidates.set(result.id, {
        id: result.id,
        version: result.latestVersion,
        sha256: result.latestSha256.toLowerCase(),
        downloadUrl: result.downloadUrl,
      })
    }
  }
  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    engines: results,
  }
}

function restoreConfig(id, oldEntry) {
  try {
    // 旧覆盖项如果本身带有效签名，原样写回；旧的无签名覆盖或默认版本直接清掉，避免回滚时又调用 setEngineOverride 因为缺签名而失败。
    if (oldEntry && oldEntry.signature) setEngineOverride(id, oldEntry)
    else clearEngineOverride(id)
  } catch (err) {
    console.error('[lx-updates] 恢复引擎配置失败:', err?.message || err)
    try {
      clearEngineOverride(id)
    } catch (_) {}
  }
}

async function applyUpdate({ engineId, requestAsync, resetEngine, validate }) {
  const id = String(engineId || '')
  const candidate = updateCandidates.get(id)
  if (!candidate) throw new Error('没有可用的更新候选，请先检查更新')
  const engine = getEngineConfig(id)
  if (!engine?.enabled) throw new Error(`${engine?.label || '音源引擎'} 未启用`)
  if (!isSha256(candidate.sha256)) throw new Error('更新候选缺少有效 SHA-256')
  const target = engine.path
  const backup = `${target}.bak`
  const temp = `${target}.update-${process.pid}-${Date.now()}`
  const oldEntry = getEngineOverride(id)
  let movedOld = false
  let replaced = false

  try {
    const parsed = new URL(candidate.downloadUrl)
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('更新地址协议不允许')
    if (id === 'ccnet' && parsed.hostname !== 'cdn.jsdelivr.net') throw new Error('CCNET 更新地址不在允许的 CDN')
    if (id === 'xinghai' && !isAllowedEngineHost(parsed.hostname, engine.allowedHosts || [])) {
      throw new Error('星海更新地址不在允许的源站列表内')
    }
    const { body } = await requestAsync(candidate.downloadUrl, {
      timeout: 30000,
      headers: { accept: 'application/javascript, text/javascript, */*', 'user-agent': 'xingxing-music-updater' },
    })
    if (typeof body !== 'string' || !body.trim()) throw new Error('更新下载内容为空')
    const buf = Buffer.from(body, 'utf8')
    const actual = sha256(buf)
    if (actual !== candidate.sha256) throw new Error(`更新文件校验失败：期望 ${candidate.sha256}，实际 ${actual}`)
    const scriptVersion = id === 'ccnet' ? parseCcnetMeta(body).version : parseScriptVersion(body)
    if (scriptVersion && normalizeVersion(scriptVersion) !== normalizeVersion(candidate.version)) {
      throw new Error(`更新文件版本不一致：期望 ${candidate.version}，实际 ${scriptVersion}`)
    }

    // 同源 SHA-256 只能防传输损坏，不能防上游/CDN/DNS 与内容一起被改。
    // 更新必须同时提供 `.sig`（Ed25519，签名对象为 {id, version, sha256}），由内置公钥验签；缺失或错误一律拒绝，不再“哈希对上就安装”。
    const signatureUrl = new URL(candidate.downloadUrl)
    signatureUrl.pathname += '.sig'
    const { body: signatureBody } = await requestAsync(signatureUrl.toString(), {
      timeout: 15000,
      headers: { accept: 'text/plain, application/octet-stream' },
    })
    const signature = String(signatureBody || '').trim()
    if (!verifyEngineSignature({ id, version: candidate.version, sha256: candidate.sha256, signature })) {
      throw new Error('更新缺少有效签名，已拒绝安装')
    }

    await fs.promises.mkdir(path.dirname(target), { recursive: true })
    await fs.promises.writeFile(temp, buf, { mode: 0o600 })
    if (fs.existsSync(target)) {
      await fs.promises.rm(backup, { force: true })
      await fs.promises.rename(target, backup)
      movedOld = true
    }
    await fs.promises.rename(temp, target)
    replaced = true
    setEngineOverride(id, { version: candidate.version, sha256: candidate.sha256, signature })
    await validate(id)
    updateCandidates.delete(id)
    return {
      ok: true,
      engineId: id,
      version: candidate.version,
      sha256: candidate.sha256,
      backup: movedOld ? backup : null,
    }
  } catch (err) {
    await fs.promises.rm(temp, { force: true }).catch(() => {})
    if (replaced) await fs.promises.rm(target, { force: true }).catch(() => {})
    if (movedOld) {
      await fs.promises.rename(backup, target).catch((restoreErr) => {
        console.error('[lx-updates] 恢复旧脚本失败:', restoreErr?.message || restoreErr)
      })
    }
    restoreConfig(id, oldEntry)
    try {
      await resetEngine(id)
    } catch (resetErr) {
      console.error('[lx-updates] 回滚后重置引擎失败:', resetErr?.message || resetErr)
    }
    throw new Error(`更新失败，已回滚：${shortError(err)}`)
  }
}

module.exports = {
  compareVersions,
  parseCcnetMeta,
  parseScriptVersion,
  parseXinghaiVersPage,
  checkLxUpdates,
  applyUpdate,
}
