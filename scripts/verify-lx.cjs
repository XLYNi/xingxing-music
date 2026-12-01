/*
 * 校验 LX 第三方内核：文件存在、SHA-256 与已知值一致。这些文件不入库（授权未核实），所以本地/CI 必须显式确认拿到的是同一份。用法：node scripts/verify-lx.cjs
 * 星海默认启用；脚本尚未下载到 userData 时只校验主源，首次兜底再下载校验。
 */
const fs = require('fs')
const crypto = require('crypto')
const path = require('path')

const { getPrimaryEngine, getSecondaryEngine } = require(
  path.join(__dirname, '..', 'electron', 'lx', 'engines.cjs'),
)

let failed = false

function verifyFile(file, expected, label) {
  if (!fs.existsSync(file)) {
    console.error(`FAIL: ${label} 缺失：${file}`)
    failed = true
    return false
  }
  const buf = fs.readFileSync(file)
  const hash = crypto.createHash('sha256').update(buf).digest('hex')
  if (hash !== expected) {
    console.error(`FAIL: ${label} SHA-256 不匹配\n  期望 ${expected}\n  实际 ${hash}`)
    failed = true
    return false
  }
  console.log(`OK: ${label} ${buf.length} bytes, sha256 ${hash}`)
  return true
}

const primary = getPrimaryEngine()
// 内置副本是安装/首次复制来源；userData 副本是实际运行文件。
// 两者都可能存在，分别按各自锁定的哈希校验，不能用升级后的哈希去验内置副本。
const primaryChecked = verifyFile(
  primary.bundledPath || primary.path,
  primary.defaultSha256 || primary.sha256,
  'CCNET 内置副本',
)
if (fs.existsSync(primary.path)) verifyFile(primary.path, primary.sha256, 'CCNET 运行副本')
if (!primaryChecked && !fs.existsSync(primary.path)) {
  console.error('FAIL: CCNET 内置副本与运行副本都不存在')
  failed = true
}

const secondary = getSecondaryEngine()
if (secondary.enabled) {
  if (!fs.existsSync(secondary.path)) {
    console.log('OK: 星海脚本尚未安装，首次需要兜底时下载并校验；当前只校验主源')
  } else {
    verifyFile(secondary.path, secondary.sha256, secondary.file)
  }
} else {
  console.log('OK: 星海第二引擎已关闭，跳过校验')
}

if (failed) process.exit(1)
