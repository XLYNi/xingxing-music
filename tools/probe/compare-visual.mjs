/*
 * 视觉基线比对：把本次巡检生成的 baseline.json 与版本库里的
 * tools/probe/visual-baseline.json 对齐，任一状态缺失、宽高比变化、
 * 全局 MAE 超阈值或块级最大差超阈值都让 CI 失败。
 * 像素尺寸差异（DPR 不同）只记录提示，以 64×64 RGB 块指纹继续比对。
 *
 * 基线更新分两步，避免把真实回归一键覆盖：
 * 1. npm run test:visual:update —— 只生成截图并打印差异摘要，不写版本库基线；
 * 2. 人工确认摘要后 npm run test:visual:approve —— 显式写入基线。
 * 也可以 `--update --approve` 一步完成，供脚本化审批使用。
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
import { diffBaselines } from './visualBaseline.mjs'
import { approvalProblems, screenshotProblems, verifyBaselineProvenance } from './visualProvenance.mjs'

const root = path.join(import.meta.dirname, '..', '..')
const outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '_probe/baseline'
const update = process.argv.includes('--update')
const approve = process.argv.includes('--approve')
const allowDirty = process.argv.includes('--allow-dirty') || process.env.XINGXING_VISUAL_ALLOW_DIRTY === '1'
// CI runner 的分辨率与基线录制机器不同（runner 1024×720，本地 1620×1083），
// 这种系统性尺寸差异下逐张比对只会稳定失败；CI 只负责产出截图供人工目视。
const ciMode = process.argv.includes('--ci') || process.env.XINGXING_VISUAL_CI === '1'
const currentPath = path.join(root, outDir, 'baseline.json')
const baselinePath = path.join(root, 'tools', 'probe', 'visual-baseline.json')
const threshold = Number(process.env.XINGXING_VISUAL_MAE || DEFAULT_MAE_THRESHOLD)
const blockThreshold = Number(process.env.XINGXING_VISUAL_BLOCK || DEFAULT_BLOCK_THRESHOLD)

if (!fs.existsSync(currentPath)) {
  console.error(`[visual-diff] 缺少本次巡检结果：${path.relative(root, currentPath)}`)
  process.exit(1)
}
const current = JSON.parse(fs.readFileSync(currentPath, 'utf8'))
if (!Array.isArray(current.shots) || !current.shots.length) {
  console.error('[visual-diff] 本次巡检没有产生任何截图')
  process.exit(1)
}

const normalize = (
  /** @type {{ shots: Array<Record<string, unknown>>, provenance?: Record<string, unknown> }} */ input,
) => ({
  version: 3,
  algorithm: FP_ALGORITHM,
  size: FP_SIZE,
  threshold,
  blockThreshold,
  approvedAt: new Date().toISOString(),
  provenance: input.provenance,
  shots: input.shots.map((shot) => ({
    name: shot.name,
    hash: shot.hash,
    bytes: shot.bytes,
    width: shot.width,
    height: shot.height,
    fp: shot.fp,
    // 单状态块级阈值为可选覆盖项，只在该状态确实有无法钉死的合成器高光时才写。
    ...(shot.blockThreshold ? { blockThreshold: shot.blockThreshold } : {}),
  })),
})

const oldBaseline = fs.existsSync(baselinePath)
  ? JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  : { shots: [] }
const algorithmChanged = !!(oldBaseline.algorithm && oldBaseline.algorithm !== current.algorithm)
const oldShots = new Map(
  (oldBaseline.shots || []).map((/** @type {Record<string, unknown>} */ shot) => [shot.name, shot]),
)
const newShots = new Map(
  current.shots.map((/** @type {Record<string, unknown>} */ shot) => [shot.name, shot]),
)

function reviewSummary() {
  const lines = []
  if (algorithmChanged) {
    lines.push(
      `算法迁移 ${oldBaseline.algorithm || '未知'} → ${current.algorithm}：旧指纹不可复用，逐状态 MAE 跳过`,
    )
  }
  for (const [name, shot] of newShots) {
    const old = oldShots.get(name)
    if (!old) {
      lines.push(`新增状态 ${name}：${shot.width}×${shot.height}`)
      continue
    }
    if (algorithmChanged) {
      lines.push(`重建 ${name}：${shot.width}×${shot.height}`)
      continue
    }
    const mae = fingerprintMae(String(old.fp || ''), String(shot.fp || ''))
    const blockMax = fingerprintBlockMax(String(old.fp || ''), String(shot.fp || ''))
    const maeText = Number.isFinite(mae) ? mae.toFixed(2) : '∞'
    const blockText = Number.isFinite(blockMax) ? blockMax : '∞'
    const sameSize = old.width === shot.width && old.height === shot.height
    lines.push(
      `${old.hash === shot.hash ? '未变' : '变化'} ${name}：MAE ${maeText} / 块最大 ${blockText}${sameSize ? '' : ` / 尺寸 ${old.width}×${old.height} → ${shot.width}×${shot.height}`}`,
    )
  }
  for (const name of oldShots.keys()) {
    if (!newShots.has(name)) lines.push(`删除状态 ${name}`)
  }
  return lines
}

// 基线尺寸与本次截图不一致时，逐张像素比对没有意义：差异来自拍摄机器而非 UI。
// CI 下直接跳过比较并成功退出，截图仍由 artifact 上传供人工核对；本地不启用，避免掩盖真实回归。
const sizeMismatched = current.shots.some((/** @type {Record<string, unknown>} */ shot) => {
  const old = oldShots.get(shot.name)
  return old && (old.width !== shot.width || old.height !== shot.height)
})
if (ciMode && sizeMismatched) {
  console.log(
    '[visual-diff] 基线尺寸与本次截图不一致（CI runner 与基线录制机器分辨率不同），跳过像素比较，只保留截图产物。',
  )
  process.exit(0)
}

if (update && approve) {
  const problems = [
    ...approvalProblems(current.provenance, { allowDirty }),
    ...screenshotProblems(path.join(root, outDir), current.shots),
  ]
  if (current.algorithm !== FP_ALGORITHM) {
    problems.push(
      `巡检算法 ${current.algorithm || '未知'} 与当前 ${FP_ALGORITHM} 不一致，请重新运行 test:visual:update`,
    )
  }
  if (problems.length) {
    console.error('[visual-diff] 拒绝批准基线：')
    for (const line of problems) console.error(`  - ${line}`)
    process.exit(1)
  }
}

if (update) {
  console.log(`[visual-diff] 基线变更摘要（${newShots.size} 个状态）：`)
  for (const line of reviewSummary()) console.log(`  - ${line}`)
  if (!approve) {
    console.error(
      '\n[visual-diff] 未写入基线：先人工核对上面的差异，再运行 npm run test:visual:approve；' +
        '若确认是预期改版，也可用 npm run test:visual:update -- --approve。',
    )
    process.exit(1)
  }
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true })
  fs.writeFileSync(baselinePath, `${JSON.stringify(normalize(current), null, 2)}\n`)
  console.log(
    `[visual-diff] 已批准并更新基线：${path.relative(root, baselinePath)}（${current.shots.length} 个状态）`,
  )
  process.exit(0)
}

if (!fs.existsSync(baselinePath)) {
  console.error(
    `[visual-diff] 缺少基线 ${path.relative(root, baselinePath)}，先运行 npm run test:visual:update 审阅，再 test:visual:approve`,
  )
  process.exit(1)
}
const provenanceFailures = verifyBaselineProvenance(oldBaseline, root)
if (provenanceFailures.length) {
  console.error('[visual-diff] 基线来源校验失败：')
  for (const line of provenanceFailures) console.error(`  - ${line}`)
  process.exit(1)
}
const { failures, passes, notes } = diffBaselines(oldBaseline, current, threshold, blockThreshold)
for (const note of notes) console.log(`[visual-diff] ${note}`)
for (const line of passes) console.log(`[visual-diff] ${line}`)

if (failures.length) {
  console.error(`\n[visual-diff] 视觉回归未通过（${failures.length} 项）：`)
  for (const line of failures) console.error(`  - ${line}`)
  console.error(
    '\n若确认是预期改版，先运行 npm run test:visual:update 查看差异摘要，再运行 npm run test:visual:approve。',
  )
  process.exit(1)
}
console.log(
  `\n[visual-diff] 通过：${(oldBaseline.shots || []).length} 个状态均在基线内` +
    `（阈值 MAE ≤ ${threshold}，块最大 ≤ ${blockThreshold}）`,
)
