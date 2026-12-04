/*
 * 动态壁纸后端：本地视频 / Live Photo / Wallpaper Engine 工程。边界：- 本地素材导入后复制到 userData/wallpapers/<assetId>/，渲染层只拿
 * wall-asset://。- Wallpaper Engine 工程不复制大文件，用 wall-project://<token>/<rel> 按工程目录读；token 只由扫描/手选产生，
 * 渲染层不能借此读任意路径。- WE 的 Scene / Application 没有可脱离 WE 的运行时，只返回“不支持直接播放”的说明。
 */
// 必须先加载 registry：协议特权要在 app ready 之前登记。
require('./wallpaper-registry.cjs')
const serve = require('./wallpaper-serve.cjs')
const importer = require('./wallpaper-import.cjs')
const engine = require('./wallpaper-engine.cjs')

module.exports = {
  register: serve.register,
  scanWallpaperEngine: engine.scanWallpaperEngine,
  importDynamicFiles: importer.importDynamicFiles,
  pruneAssets: serve.pruneAssets,
}
