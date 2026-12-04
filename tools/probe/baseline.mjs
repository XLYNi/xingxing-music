/*
 * 静态截图基线：只跑「页面级」状态，不碰动画、不钉帧。给 CSS 去重提供像素比对参照：
 * 改前存一份，改后逐状态算 MAE。侧栏项一律按 .side-nav 里的文字定位，避免坐标落到歌单行。
 *
 * 连接、点击、等待、截图等 CDP 操作在 baseline-helpers.mjs；状态编排按 A/B/歌词
 * 三个模块拆分，主文件只负责顺序、汇总与 provenance 落盘。
 */
import fs from 'node:fs'
import path from 'node:path'
import { FP_ALGORITHM } from './visualFingerprint.mjs'
import { collectProvenance } from './visualProvenance.mjs'
import { createBaselineHelpers } from './baseline-helpers.mjs'
import { captureMainStates } from './baseline-states-a.mjs'
import { captureSecondaryStates } from './baseline-states-b.mjs'
import { captureLyricsStates } from './baseline-lyrics.mjs'

const outDir = process.argv[2] || '_probe/baseline'
const helpers = await createBaselineHelpers({ outDir })
const shots = []

await captureMainStates({ ...helpers, shots })
await captureSecondaryStates({ ...helpers, shots })
await captureLyricsStates({ ...helpers, shots })

fs.writeFileSync(
  `${outDir}/baseline.json`,
  JSON.stringify(
    {
      version: 3,
      at: new Date().toISOString(),
      algorithm: FP_ALGORITHM,
      provenance: collectProvenance(path.join(import.meta.dirname, '..', '..')),
      shots,
    },
    null,
    2,
  ),
)
console.log('saved', outDir)
helpers.main.ws.close()
