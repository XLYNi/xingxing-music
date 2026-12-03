// 第三方 qqmusic-api-enhanced 的唯一加载入口。
// 不再把 node_modules/<包名>/main.js 写死；先用标准包解析定位，打包后再把 asar 内路径映射到 asarUnpacked（electron-builder 已配置解包该包）。
const path = require('path')
const fs = require('fs')
const { pathToFileURL } = require('url')

/** @type {Promise<Record<string, unknown>> | null} */
let apiPromise = null

function resolvePackageEntry() {
  let entry = ''
  try {
    entry = require.resolve('qqmusic-api-enhanced')
  } catch {
    entry = path.join(__dirname, '..', '..', 'node_modules', 'qqmusic-api-enhanced', 'main.js')
  }
  // asar 内的动态 import 不可靠，按 electron-builder 的 asarUnpack 规则改到 unpacked 目录。
  if (entry.includes(`${path.sep}app.asar${path.sep}`) && process.resourcesPath) {
    entry = entry.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`)
  }
  return entry
}

/** @returns {Promise<Record<string, unknown>>} */
function loadQqMusicApi() {
  if (!apiPromise) {
    const entry = resolvePackageEntry()
    if (!fs.existsSync(entry)) {
      throw new Error(`QQ 音乐 SDK 未找到：${entry}`)
    }
    apiPromise = import(pathToFileURL(entry).href)
      // 加载失败不缓存 rejected Promise，后续还能重试。
      .catch((err) => {
        apiPromise = null
        throw err
      })
  }
  return apiPromise
}

module.exports = { loadQqMusicApi, resolvePackageEntry }
