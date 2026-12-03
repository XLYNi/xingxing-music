// 统一持久化路径（ 凭证不出仓库）
// 打包后 __dirname/.. 在 asar 内只读，必须写 userData
// dev 也写 userData 下的 dev-data 子目录 —— 明文 Cookie / session 不该躺在工程根。
// main.cjs 在加载任何业务模块前把最终目录写进 XINGXING_DATA_DIR，避免各模块在 app ready 前各自冻结一份路径；纯 Node 环境也不再把项目根当回退目录。
const fs = require('fs')
const os = require('os')
const path = require('path')
/** @type {import('electron').App | null} */
let app = null
try {
  app = require('electron').app || null
} catch {
  /* 纯 node 环境（构建/测试）下无 app */
}

const ROOT = path.join(__dirname, '..')
const EXPLICIT_DIR = String(process.env.XINGXING_DATA_DIR || '').trim()

/** @returns {string} */
function dataDir() {
  if (EXPLICIT_DIR) return EXPLICIT_DIR
  if (app) {
    try {
      const base = app.getPath('userData')
      return app.isPackaged ? base : path.join(base, 'dev-data')
    } catch {
      /* 忽略 */
    }
  }
  // 纯 Node 构建/测试没有 Electron userData，写到系统临时目录
  // 绝不回退项目根，否则明文凭据/缓存会再次污染仓库。
  return path.join(os.tmpdir(), 'xingxing-music-data')
}

/** @param {string} dir @param {string} name @returns {string} */
function migrateLegacy(dir, name) {
  const target = path.join(dir, name)
  const legacy = path.join(ROOT, name)
  if (target === legacy) return target
  // 凭据类文件不能"复制成功、原文件没删掉"就静默收工，否则仓库根与 userData 会同时留下明文。删不掉原文件就回滚 target 并报错。
  const SENSITIVE = /cookie|session|token|credential/i.test(name)
  try {
    if (!fs.existsSync(target) && fs.existsSync(legacy)) {
      fs.mkdirSync(dir, { recursive: true })
      fs.copyFileSync(legacy, target)
      try {
        fs.chmodSync(target, 0o600)
      } catch {}
      try {
        fs.unlinkSync(legacy)
      } catch (/** @type {any} */ e) {
        if (SENSITIVE) {
          try {
            fs.unlinkSync(target)
          } catch {}
          throw new Error('无法移除仓库内的明文凭据文件，请手动删除：' + legacy)
        }
        throw e
      }
      console.log('[data-path] migrated', name, '->', dir)
    } else if (SENSITIVE && fs.existsSync(target) && fs.existsSync(legacy)) {
      // 目标已存在且旧明文仍在：只有确认目标已经是加密格式（SS1:）时才删旧明文
      // 两边都还是明文/内容不同则不动，宁可留日志也不误删可能更新的登录态。
      const targetText = fs.readFileSync(target, 'utf8')
      if (targetText.startsWith('SS1:')) {
        fs.unlinkSync(legacy)
        console.log('[data-path] removed legacy plaintext', name)
      } else {
        console.warn('[data-path] 旧明文与目标同时存在且目标未加密，保留待人工确认:', legacy)
      }
    }
  } catch (/** @type {any} */ err) {
    console.warn('[data-path] migrate failed:', name, err instanceof Error ? err.message : String(err))
  }
  return target
}

let ensuredDir = ''
const migratedNames = new Set()
/** @param {string} name @returns {string} */
function dataFile(name) {
  const dir = dataDir()
  // 模块加载期会连续调 dataFile 十几次，mkdir 与 legacy 探测只需要做一次。
  if (ensuredDir !== dir) {
    try {
      fs.mkdirSync(dir, { recursive: true })
    } catch {
      /* 忽略 */
    }
    ensuredDir = dir
  }
  const migrationKey = dir + '\u0000' + name
  if (migratedNames.has(migrationKey)) return path.join(dir, name)
  migratedNames.add(migrationKey)
  return migrateLegacy(dir, name)
}

module.exports = { dataDir, dataFile }
