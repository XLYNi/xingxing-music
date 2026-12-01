/*
 * 打包前许可闸门。electron/lx/ 下的第三方音源内核来源/再分发条款未核实，不能默认随安装包分发。确认已获得再分发授权后，显式设置对应 ACK 环境变量再执行 npm run dist：-
 * CCNET：LX_CCNET_LICENSE_ACK=1
 * - 星海：LX_XINGHAI_LICENSE_ACK=1（仅在 XINGXING_LX_SECONDARY=1 时检查）
 */
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const lxDir = path.join(root, 'electron', 'lx')
const { getEnabledEngines } = require(path.join(lxDir, 'engines.cjs'))

let failed = false
let checked = 0

for (const engine of getEnabledEngines()) {
  checked += 1
  // 主源运行副本已迁到 userData；随包分发的是 electron/lx 下的内置副本，许可闸门必须检查这份内置文件，而不是用户可写目录里的运行时副本。
  const packagedPath = engine.bundledPath || engine.path
  if (!fs.existsSync(packagedPath)) {
    if (engine.role === 'primary') {
      console.log(`OK 未检测到 electron/lx/${engine.file}，无需许可确认`)
      continue
    }
    console.error(`检测到启用的备用引擎 ${engine.label}，但文件不存在：${packagedPath}`)
    failed = true
    continue
  }

  const rel = path.relative(lxDir, packagedPath)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    console.error(`启用的引擎 ${engine.label} 不在 electron/lx/ 下，无法随安装包分发：${packagedPath}`)
    failed = true
    continue
  }

  if (process.env[engine.ackEnv] !== '1') {
    console.error(`检测到 electron/lx/${engine.file}：其来源与再分发条款尚未核实。`)
    console.error(`若你已确认有权随安装包分发该内核，请设置 ${engine.ackEnv}=1 后重试。`)
    console.error(`PowerShell 示例：$env:${engine.ackEnv}='1'; npm run dist`)
    failed = true
    continue
  }
  console.log(`OK 已确认 ${engine.label} 再分发许可`)
}

if (!checked) {
  console.log('OK 未检测到启用的 LX 内核，无需许可确认')
}
if (failed) process.exit(1)
