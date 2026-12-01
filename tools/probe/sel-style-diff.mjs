/*
 * 两份 sel-style-snapshot 的 JSON 逐条比对：同一选择器命中元素数一致、每个元素 rect 一致、每个观察属性一致，才算 DIFF=0。用法：node
 * tools/probe/sel-style-diff.mjs <old.json> <new.json>
 */
import fs from 'node:fs'

const [a, b] = [
  JSON.parse(fs.readFileSync(process.argv[2], 'utf8')),
  JSON.parse(fs.readFileSync(process.argv[3], 'utf8')),
]

let diff = 0
const lines = []
/* 只比两边都有的选择器：观察名单会随改动变化，名单外的选择器在另一份里
   可能不存在，这不算样式差异。 */
const common = [...Object.keys(a)].filter((k) => k in b)
const onlyOld = Object.keys(a).filter((k) => !(k in b)).length
const onlyNew = Object.keys(b).filter((k) => !(k in a)).length
for (const sel of common) {
  const A = a[sel] || { count: 0 }
  const B = b[sel] || { count: 0 }
  if (A.count !== B.count) {
    lines.push(`[元素数] ${sel}: ${A.count} → ${B.count}`)
    diff++
    continue
  }
  if (!A.rows) continue
  for (let i = 0; i < A.rows.length; i++) {
    const ra = A.rows[i],
      rb = B.rows[i]
    if (!rb) {
      lines.push(`[缺行] ${sel}#${i}`)
      diff++
      continue
    }
    if (ra.rect.join() !== rb.rect.join()) {
      lines.push(`[rect] ${sel}#${i}: ${ra.rect.join(',')} → ${rb.rect.join(',')}`)
      diff++
    }
    for (const p of new Set([...Object.keys(ra.v), ...Object.keys(rb.v)])) {
      if (ra.v[p] !== rb.v[p]) {
        lines.push(`[${p}] ${sel}#${i}: ${ra.v[p]} → ${rb.v[p]}`)
        diff++
      }
    }
  }
}
console.log('DIFF =', diff)
for (const l of lines.slice(0, 40)) console.log('  ', l)
if (lines.length > 40) console.log('  ... 其余', lines.length - 40, '条')
process.exit(diff === 0 ? 0 : 1)
