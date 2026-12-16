/*
 * 打包前补齐 LX 引擎内置副本。
 *
 * 第三方引擎脚本被 .gitignore 排除，干净检出（CI / 新机器）里 electron/lx 下没有它们：
 * 这里按 engines.cjs 里锁定的 sourceUrl 下载并校验 SHA-256，已有副本则只校验哈希不联网。
 * 任何一项缺失或哈希不符都直接失败，防止打出缺主引擎或混入被篡改脚本的安装包。
 */
const path = require('path')

const root = path.resolve(__dirname, '..')
const lxDir = path.join(root, 'electron', 'lx')
const { getEnabledEngines } = require(path.join(lxDir, 'engines.cjs'))
const { ensureBundledScript } = require(path.join(lxDir, 'engine-install.cjs'))

async function main() {
  let failed = false
  for (const engine of getEnabledEngines()) {
    if (!engine.bundledPath) continue
    try {
      const result = await ensureBundledScript(engine)
      console.log(
        `OK ${engine.label}：${result.downloaded ? '已按锁定哈希补齐内置副本' : '内置副本校验通过'}`,
      )
    } catch (err) {
      failed = true
      console.error(`[lx-engines] ${engine.label} 失败：${err && err.message ? err.message : err}`)
    }
  }
  if (failed) process.exit(1)
}

main().catch((err) => {
  console.error(`[lx-engines] 失败：${err && err.message ? err.message : err}`)
  process.exit(1)
})
