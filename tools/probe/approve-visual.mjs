/*
 * 显式批准视觉基线：读取最近一次 test:visual:update 的 _probe/baseline/baseline.json，
 * 打印与版本库基线的差异摘要，然后写入 tools/probe/visual-baseline.json。
 * 与 test:visual:update 分开，避免截图脚本一把覆盖掉真实回归。
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  DEFAULT_BLOCK_THRESHOLD,
  DEFAULT_MAE_THRESHOLD,
  FP_ALGORITHM,
  FP_SIZE,
  fingerprintBlockMax,
  fingerprintMae,
} from './visualFingerprint.mjs'
import { approvalProblems, screenshotProblems } from './visualProvenance.mjs'

const root = path.join(import.meta.dirname, '..', '..')
// 与 test:visual:update 共用同一个输出目录。原先固定读 _probe/baseline，
// 自定义 XINGXING_VISUAL_OUT 跑出来的结果会被忽略，审批实际盖章的是上一轮旧图与旧 provenance。
const outDir = process.env.XINGXING_VISUAL_OUT
  ? path.resolve(root, process.env.XINGXING_VISUAL_OUT)
  : path.join(root, '_probe', 'baseline')
const currentPath = path.join(outDir, 'baseline.json')
const baselinePath = path.resolve(
  root,
  process.env.XINGXING_VISUAL_BASELINE || 'tools/probe/visual-baseline.json',
)
const threshold = Number(process.env.XINGXING_VISUAL_MAE || DEFAULT_MAE_THRESHOLD)
const blockThreshold = Number(process.env.XINGXING_VISUAL_BLOCK || DEFAULT_BLOCK_THRESHOLD)
const allowDirty = process.argv.includes('--allow-dirty') || process.env.XINGXING_VISUAL_ALLOW_DIRTY === '1'

if (!fs.existsSync(currentPath)) {
  console.error('[visual-approve] 没有待批准的巡检结果，请先运行 npm run test:visual:update')
  process.exit(1)
}
const current = JSON.parse(fs.readFileSync(currentPath, 'utf8'))
if (!Array.isArray(current.shots) || !current.shots.length) {
  console.error('[visual-approve] 巡检结果没有截图，拒绝写入基线')
  process.exit(1)
}
const problems = [
  ...approvalProblems(current.provenance, { allowDirty }),
  ...screenshotProblems(path.dirname(currentPath), current.shots),
]
if (current.algorithm !== FP_ALGORITHM) {
  problems.push(
    `巡检算法 ${current.algorithm || '未知'} 与当前 ${FP_ALGORITHM} 不一致，请重新运行 npm run test:visual:update`,
  )
}
if (problems.length) {
  console.error('[visual-approve] 拒绝审批：')
  for (const line of problems) console.error(`  - ${line}`)
  process.exit(1)
}
const baseline = fs.existsSync(baselinePath)
  ? JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  : { shots: [] }
const oldShots = new Map(
  (baseline.shots || []).map((/** @type {Record<string, unknown>} */ shot) => [shot.name, shot]),
)
const newShots = new Map(
  current.shots.map((/** @type {Record<string, unknown>} */ shot) => [shot.name, shot]),
)
const algorithmChanged = !!(baseline.algorithm && baseline.algorithm !== FP_ALGORITHM)

console.log('[visual-approve] 待批准差异摘要：')
if (algorithmChanged) {
  console.log(
    `  - 算法迁移 ${baseline.algorithm || '未知'} → ${FP_ALGORITHM}：旧指纹不可复用，逐状态 MAE 跳过`,
  )
}
for (const [name, shot] of newShots) {
  const old = oldShots.get(name)
  if (!old) {
    console.log(`  - 新增 ${name}：${shot.width}×${shot.height}`)
    continue
  }
  if (algorithmChanged) {
    console.log(`  - 重建 ${name}：${shot.width}×${shot.height}`)
    continue
  }
  const mae = fingerprintMae(String(old.fp || ''), String(shot.fp || ''))
  const blockMax = fingerprintBlockMax(String(old.fp || ''), String(shot.fp || ''))
  console.log(
    `  - ${old.hash === shot.hash ? '未变' : '变化'} ${name}：` +
      `MAE ${Number.isFinite(mae) ? mae.toFixed(2) : '∞'} / 块最大 ${Number.isFinite(blockMax) ? blockMax : '∞'}`,
  )
}
for (const name of oldShots.keys()) {
  if (!newShots.has(name)) console.log(`  - 删除 ${name}`)
}

const next = {
  version: 3,
  algorithm: FP_ALGORITHM,
  size: FP_SIZE,
  threshold,
  blockThreshold,
  approvedAt: new Date().toISOString(),
  provenance: current.provenance,
  shots: current.shots.map((/** @type {Record<string, unknown>} */ shot) => ({
    name: shot.name,
    hash: shot.hash,
    bytes: shot.bytes,
    width: shot.width,
    height: shot.height,
    fp: shot.fp,
    // 单状态块级阈值：只有确实存在无法钉死的合成器高光时才随状态一起写入基线。
    ...(shot.blockThreshold ? { blockThreshold: shot.blockThreshold } : {}),
  })),
}
fs.writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`)
console.log(`[visual-approve] 已写入 ${path.relative(root, baselinePath)}（${next.shots.length} 个状态）`)
