/*
 * 对比两次 computed-style 指纹，按「元素 + 属性」列出变化。
 *
 * CSS 迁域时，像素一致只是结果，这里给出原因：哪一行 DOM 的哪个属性变了。
 * 期望：迁移前后零差异；有任何差异都必须先解释清楚，再决定改规则还是放弃迁移。
 *
 * 用法：node tools/probe/compare-computed-style.mjs _probe/styles-before _probe/styles-after
 */
import fs from 'node:fs'
import path from 'node:path'
import { fingerprintBlockMax, fingerprintMae } from './visualFingerprint.mjs'

const [beforeDir, afterDir] = process.argv.slice(2)
if (!beforeDir || !afterDir) {
  console.error('用法：node tools/probe/compare-computed-style.mjs <before-dir> <after-dir>')
  process.exit(2)
}
const read = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'styles.json'), 'utf8'))

/* 动画/插值会让 px 值出现 1e-5 级抖动；按 2 位小数归一，只比有意义的差异。 */
/** @param {unknown} value */
const norm = (value) =>
  String(value).replace(/-?\d+(?:\.\d+)?/g, (n) => String(Math.round(Number(n) * 100) / 100))

const before = read(beforeDir)
const after = read(afterDir)
if (before.props.join('|') !== after.props.join('|')) {
  console.error('属性清单变了：先统一 CSS 来源再比较')
  process.exit(1)
}

const mae = fingerprintMae(before.screenFp, after.screenFp)
const block = fingerprintBlockMax(before.screenFp, after.screenFp)
console.log(`[computed-style] 截图指纹：MAE ${mae.toFixed(3)} / 块最大 ${block}`)

const changed = []
for (const theme of ['light', 'dark']) {
  const a = before.themes[theme]
  const b = after.themes[theme]
  if (a.length !== b.length) {
    console.error(`${theme} 元素数量 ${a.length} → ${b.length}：页面结构变了，不能在同一次巡检里比较`)
    process.exit(1)
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i].cls !== b[i].cls || a[i].tag !== b[i].tag) {
      console.error(`${theme}#${i} DOM 顺序变了：${a[i].cls} → ${b[i].cls}`)
      process.exit(1)
    }
    for (const prop of before.props) {
      if (norm(a[i][prop]) === norm(b[i][prop])) continue
      changed.push({
        theme,
        i,
        el: `${a[i].tag}.${a[i].cls}`.slice(0, 60),
        prop,
        from: a[i][prop],
        to: b[i][prop],
      })
    }
  }
}

const pixelOk = mae <= 2.5 && block <= 20
if (!changed.length && pixelOk) {
  console.log('[computed-style] 逐元素逐属性一致：零差异')
  process.exit(0)
}

console.log(`[computed-style] 发现 ${changed.length} 处差异：`)
for (const c of changed.slice(0, 3000)) {
  console.log(`  ${c.theme}#${c.i} ${c.el} :: ${c.prop} : ${c.from} → ${c.to}`)
}
if (changed.length > 3000) console.log(`  ... 另有 ${changed.length - 3000} 处`)
process.exit(1)
