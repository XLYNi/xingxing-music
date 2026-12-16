/*
 * LX 音源引擎清单：CCNET 始终是主源，星海默认作为第二引擎，只有主源失败才调用。两个脚本都只在独立 utilityProcess 中执行；这里只描述“怎么加载”，不参与取流逻辑。CCNET 内置副本留在
 * electron/lx 作为首次安装来源（缺失时由 fetch-lx-engines 按锁定地址补齐），运行时副本与星海一样放 userData/lx；更新后的版本/哈希写到 userData/lx/engine-state.json，重启后仍然生效。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { writeFileAtomic } = require('../lib/atomic-write.cjs')
const { isSha256 } = require('../lib/hash.cjs')
const { verifyEngineSignature } = require('./engine-signing.cjs')

const DATA_DIR =
  String(process.env.XINGXING_DATA_DIR || '').trim() || path.join(os.tmpdir(), 'xingxing-music-data')
const PRIMARY_FILE = 'CCNET.js'
const PRIMARY_BUNDLED_PATH = path.join(__dirname, PRIMARY_FILE)
const DEFAULT_PRIMARY_PATH = path.join(DATA_DIR, 'lx', PRIMARY_FILE)
// 仓库不提交 CCNET 脚本（.gitignore 排除），干净检出/CI 打包时按锁定 commit 的固定地址补齐并校验哈希。
const PRIMARY_SOURCE_URL =
  'https://cdn.jsdelivr.net/gh/chao921125/document@16b541b8b37b1fb00b6c7248f209e379cd73050f/Source/lxmusic/CCNET.js'
const SECONDARY_FILE = 'xinghai-music-sourcev3.2.23.js'
const SECONDARY_BUNDLED_PATH = path.join(__dirname, SECONDARY_FILE)
const DEFAULT_SECONDARY_PATH = path.join(DATA_DIR, 'lx', SECONDARY_FILE)
const SECONDARY_SOURCE_URL = 'https://zrcdy.dpdns.org/lx/xinghai-music-sourcev3.2.23.js'
const SECONDARY_SCRIPT_PATH = path.resolve(process.env.XINGXING_LX_SECONDARY_SCRIPT || DEFAULT_SECONDARY_PATH)
const STATE_PATH = path.join(DATA_DIR, 'lx', 'engine-state.json')

/** @typedef {{ id: string, label: string, labelBase: string, version: string, defaultVersion: string, file: string, path: string, bundledPath?: string, sha256: string, defaultSha256: string, role: string, enabled: boolean, license: string, ackEnv: string, allowedHosts: string[], maxCrashes: number, sourceUrl?: string }} EngineConfig */
/** @typedef {{ version?: string, sha256?: string, signature?: string, updatedAt?: string }} EngineOverride */

/** @type {EngineConfig[]} */

const ENGINES = [
  {
    id: 'ccnet',
    label: 'CCNET 3.7.0',
    labelBase: 'CCNET',
    version: '3.7.0',
    defaultVersion: '3.7.0',
    file: PRIMARY_FILE,
    path: DEFAULT_PRIMARY_PATH,
    bundledPath: PRIMARY_BUNDLED_PATH,
    sha256: '107c2ae0f95461ab360b7343f5507d886247734f86302f0ab422fe478e017c26',
    defaultSha256: '107c2ae0f95461ab360b7343f5507d886247734f86302f0ab422fe478e017c26',
    role: 'primary',
    enabled: true,
    sourceUrl: PRIMARY_SOURCE_URL,
    license: 'unverified',
    ackEnv: 'LX_CCNET_LICENSE_ACK',
    allowedHosts: [
      // CCNET 自身更新/鉴权与内置音源会访问的站点；只放行实际观测到的公网域名/IP。
      // 通配 `*.` 只覆盖子域，新增未知域名会被拒绝，需先复核再补进这里。
      '103.79.184.97',
      '171.80.3.149',
      '8.137.89.103',
      '*.bzxhkj.com',
      '*.dpdns.org',
      '*.ceseet.me',
      '*.zddyr.top',
      'api.ip.sb',
      'api.ipify.org',
      'ipinfo.io',
      // 酷我/酷狗/QQ/网易/咪咕及字节系封面与媒体 CDN
      '*.kuwo.cn',
      '*.kugou.com',
      '*.qq.com',
      '*.gtimg.cn',
      '*.qpic.cn',
      '*.126.net',
      '*.163.com',
      '*.migu.cn',
      '*.douyin.com',
      '*.douyinpic.com',
      '*.byteimg.com',
      '*.bdcgslb.com',
      '*.smtcdns.com',
    ],
    maxCrashes: 3,
  },
  {
    id: 'xinghai',
    label: '星海音乐源 3.2.23',
    labelBase: '星海音乐源',
    version: '3.2.23',
    defaultVersion: '3.2.23',
    file: path.basename(SECONDARY_SCRIPT_PATH),
    path: SECONDARY_SCRIPT_PATH,
    // 显式覆盖路径时由调用方自带脚本，不能把默认内置副本复制到自定义路径。
    bundledPath: SECONDARY_SCRIPT_PATH === DEFAULT_SECONDARY_PATH ? SECONDARY_BUNDLED_PATH : undefined,
    sha256: '32354bd9c539e15c96cf3c3bbeff862ea446b17097eb40730ed0a14b3f400cee',
    defaultSha256: '32354bd9c539e15c96cf3c3bbeff862ea446b17097eb40730ed0a14b3f400cee',
    role: 'fallback',
    // 默认启用；XINGXING_LX_SECONDARY=0 可强制关闭。脚本缺失时不会影响主源，首次真正需要兜底时再下载到 userData，或由启动预热提前下载。
    enabled: process.env.XINGXING_LX_SECONDARY !== '0',
    sourceUrl: SECONDARY_SOURCE_URL,
    license: 'unverified',
    ackEnv: 'LX_XINGHAI_LICENSE_ACK',
    allowedHosts: [
      // 3.2.23 起星海把主域名收敛到 yy.kxwa.top（旧 zddyr 域名被注册局封禁）；
      // zrcdy.dpdns.org 只用于本仓下载上游脚本。
      'yy.kxwa.top',
      'zrcdy.dpdns.org',
      'music-api.gdstudio.xyz',
      'api.chksz.com',
    ],
    maxCrashes: 3,
  },
]

/** @param {unknown} value */
function isVersion(value) {
  return /^\d+(?:\.\d+)+$/.test(String(value || ''))
}

/** @returns {Record<string, EngineOverride>} */
function readState() {
  try {
    const raw = fs.readFileSync(STATE_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** @param {EngineConfig} engine @param {EngineOverride | undefined} entry */
function applyOverride(engine, entry) {
  if (!entry || typeof entry !== 'object') return
  const version = String(entry.version || '').trim()
  const sha256 = String(entry.sha256 || '').trim().toLowerCase()
  if (!isVersion(version) || !isSha256(sha256)) return
  // 只接受带有效签名的覆盖项；旧的无签名 engine-state 会被忽略并回退内置版本。
  if (!verifyEngineSignature({ id: engine.id, version, sha256, signature: entry.signature })) return
  engine.version = version
  engine.sha256 = sha256
  engine.label = `${engine.labelBase} ${version}`
}

const overrides = readState()
for (const engine of ENGINES) applyOverride(engine, overrides[engine.id])

/** @param {unknown} id @returns {EngineConfig | null} */
function getEngineConfig(id) {
  const key = String(id || '')
  return ENGINES.find((engine) => engine.id === key) || null
}

function getEnabledEngines() {
  return ENGINES.filter((engine) => engine.enabled)
}

function getPrimaryEngine() {
  return getEngineConfig('ccnet')
}

/** @param {unknown} id @returns {EngineOverride | null} */
function getEngineOverride(id) {
  return readState()[String(id || '')] || null
}

function getSecondaryEngine() {
  return getEngineConfig('xinghai')
}

/* 更新器在替换脚本后调用：先写状态，再让配置指向新版本。状态文件写失败就保持旧配置，调用方负责恢复旧脚本。 */
/** @param {unknown} id @param {EngineOverride | undefined} entry */
function setEngineOverride(id, entry) {
  const key = String(id || '')
  const engine = getEngineConfig(key)
  if (!engine) throw new Error('未知音源引擎')
  const version = String(entry?.version || '').trim()
  const sha256 = String(entry?.sha256 || '').trim().toLowerCase()
  const signature = String(entry?.signature || '').trim()
  if (!isVersion(version) || !isSha256(sha256)) throw new Error('更新版本或哈希格式不正确')
  if (!verifyEngineSignature({ id: key, version, sha256, signature })) throw new Error('引擎更新签名无效，拒绝写入')
  const state = readState()
  state[key] = { version, sha256, signature, updatedAt: new Date().toISOString() }
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true })
  if (!writeFileAtomic(STATE_PATH, JSON.stringify(state, null, 2))) throw new Error('引擎状态写入失败')
  applyOverride(engine, state[key])
}

/** @param {unknown} id */
function clearEngineOverride(id) {
  const key = String(id || '')
  const engine = getEngineConfig(key)
  if (!engine) throw new Error('未知音源引擎')
  const state = readState()
  delete state[key]
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true })
  if (!writeFileAtomic(STATE_PATH, JSON.stringify(state, null, 2))) throw new Error('引擎状态写入失败')
  engine.version = engine.defaultVersion
  engine.sha256 = engine.defaultSha256
  engine.label = `${engine.labelBase} ${engine.defaultVersion}`
}

module.exports = {
  ENGINES,
  getEngineConfig,
  getEnabledEngines,
  getPrimaryEngine,
  getSecondaryEngine,
  getEngineOverride,
  setEngineOverride,
  clearEngineOverride,
  getEngineStatePath: () => STATE_PATH,
}
