// 统一持久化路径（P2-14 / S-2 / 凭证不出仓库）
// 打包后 __dirname/.. 在 asar 内只读，必须写 userData；
// dev 也写 userData 下的 dev-data 子目录 —— 明文 Cookie / session 不该躺在工程根。
// 首次启动做一次性迁移：根目录若有旧文件，复制到新位置后删掉旧文件。
const fs = require('fs')
const path = require('path')
let app = null
try { app = require('electron').app } catch (_) { /* 纯 node 环境（构建/测试）下无 app，回退项目根 */ }

const ROOT = path.join(__dirname, '..')

function dataDir() {
  if (app) {
    try {
      const base = app.getPath('userData')
      return app.isPackaged ? base : path.join(base, 'dev-data')
    } catch (_) { /* 忽略 */ }
  }
  return ROOT
}

function migrateLegacy(dir, name) {
  const target = path.join(dir, name)
  const legacy = path.join(ROOT, name)
  if (target === legacy) return target
  try {
    if (!fs.existsSync(target) && fs.existsSync(legacy)) {
      fs.mkdirSync(dir, { recursive: true })
      fs.copyFileSync(legacy, target)
      fs.unlinkSync(legacy)
      console.log('[data-path] migrated', name, '->', dir)
    }
  } catch (err) {
    console.warn('[data-path] migrate failed:', name, err && err.message)
  }
  return target
}

function dataFile(name) {
  const dir = dataDir()
  try { fs.mkdirSync(dir, { recursive: true }) } catch (_) { /* 忽略 */ }
  return migrateLegacy(dir, name)
}

module.exports = { dataFile }
