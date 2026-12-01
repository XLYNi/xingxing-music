/* 比较两份 computed 快照：列出每个选择器「属性名: 旧值 → 新值」的差异。用法：node <a.json> <b.json> */
import fs from 'node:fs'

const a = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const b = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'))
let total = 0
const rows = []

for (const sel of Object.keys(a)) {
  const A = a[sel]
  const B = b[sel]
  if (!B) {
    rows.push([sel, '整个选择器在新快照里缺失'])
    total++
    continue
  }
  if ((A.count || 0) !== (B.count || 0)) {
    rows.push([sel, `元素数 ${A.count} → ${B.count}`])
    total++
  }
  const ra = JSON.stringify(A.rect)
  const rb = JSON.stringify(B.rect)
  if (ra !== rb) {
    rows.push([sel, `rect ${ra} → ${rb}`])
    total++
  }
  if (!A.props || !B.props) continue
  for (const k of new Set([...Object.keys(A.props), ...Object.keys(B.props)])) {
    const va = A.props[k]
    const vb = B.props[k]
    if (va !== vb) {
      rows.push([sel, `${k}: ${va} → ${vb}`])
      total++
    }
  }
}

for (const [sel, msg] of rows) console.log(sel.padEnd(34), msg)
console.log(total === 0 ? 'DIFF = 0（计算样式逐条相等）' : `DIFF = ${total}`)
