/*
 * 壁纸 asset 目录回收的纯文件逻辑。与 Electron 解耦，便于单测。
 * 只处理 16 位小写 hex 目录：这是 wallpaper.cjs 生成的 asset id 形状；
 * 其他目录（含 Wallpaper Engine 工程、用户误放文件）一律不碰。
 */
const path = require('path')
const fsp = require('fs').promises

const ASSET_ID = /^[a-f0-9]{16}$/

/**
 * @param {string} rootDir
 * @param {string[]} activeIds
 * @returns {Promise<{ ok: true, removed: number }>}
 */
async function pruneAssetDirs(rootDir, activeIds) {
  const keep = new Set(
    (Array.isArray(activeIds) ? activeIds : [])
      .map((id) => String(id || '').toLowerCase())
      .filter((id) => ASSET_ID.test(id)),
  )
  let removed = 0
  /** @type {import('fs').Dirent[]} */
  let entries
  try {
    entries = await fsp.readdir(rootDir, { withFileTypes: true })
  } catch (/** @type {any} */ err) {
    const e = /** @type {NodeJS.ErrnoException} */ (err)
    if (e.code === 'ENOENT') return { ok: true, removed: 0 }
    throw err
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !ASSET_ID.test(entry.name)) continue
    if (keep.has(entry.name)) continue
    await fsp.rm(path.join(rootDir, entry.name), { recursive: true, force: true })
    removed++
  }
  return { ok: true, removed }
}

module.exports = { pruneAssetDirs, ASSET_ID }
