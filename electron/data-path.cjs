// 统一持久化路径（P2-14 / S-2）
// dev 模式沿用项目根目录下的凭证文件，方便本地调试与已有的扫码登录态；
// 打包后 __dirname/.. 位于 asar 内只读，Cookie / session 必须写到 userData，否则登录态无法保存。
const path = require('path')
let app = null
try { app = require('electron').app } catch (_) { /* 纯 node 环境（构建/测试）下无 app，回退项目根 */ }

function dataFile(name) {
  if (app && app.isPackaged) {
    try { return path.join(app.getPath('userData'), name) } catch (_) { /* 忽略 */ }
  }
  return path.join(__dirname, '..', name)
}

module.exports = { dataFile }
