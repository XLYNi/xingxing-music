#!/usr/bin/env node
/*
 * 生成引擎覆盖项签名，供手动写入 engine-state.json：node scripts/lx-sign-engine.cjs <engineId> <version> <sha256> <privateKeyPath>
 * 私钥只放在发布机/CI secret 中，不能进仓库或安装包。
 */
const fs = require('fs')
const { signEngineEntry } = require('../electron/lx/engine-signing.cjs')

const [id, version, sha256, keyPath] = process.argv.slice(2)
if (!id || !version || !sha256 || !keyPath) {
  console.error('用法: node scripts/lx-sign-engine.cjs <engineId> <version> <sha256> <privateKeyPath>')
  process.exit(1)
}
const signature = signEngineEntry({ id, version, sha256 }, fs.readFileSync(keyPath, 'utf8'))
process.stdout.write(signature + '\n')
