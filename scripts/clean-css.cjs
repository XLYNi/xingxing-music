/* 一次性 CSS 清理脚本（审查清单 P1-05 / P2-14 的落地工具）
   只做"删了就等价"的变换：
   1) 去掉引用了已删除节点的选择器片段（.nav-stage / .stage-art-glow / .content > .glass-layer）；
      分组选择器里只删那一段，整组都死才删整条规则。
   2) 统计精确重复规则数与 !important 数（只报告，不改写，避免丢失注释）。
   @media/@supports/@layer 递归进去处理；@font-face/@keyframes 原样跳过。
   用法: node scripts/clean-css.cjs src/ui-liquid.css src/ui-v2.css src/styles.css */
const fs = require('fs')
const path = require('path')

const DEAD_PART = /(\.nav-stage|\.stage-art-glow)/
const CONTENT_LAYER = /\.content[^,{]*>\s*\.glass-layer/
const isDead = (sel) => DEAD_PART.test(sel) || CONTENT_LAYER.test(sel)

/* 顶层逗号切分：:is(a, b) / :not(a, b) 里的逗号不算分组分隔符。
   之前粗暴 split(',') 会把 :is([data-theme="dark"], [data-ink="light"]) .x
   切成两半，删掉带 .nav-stage 的那半之后留下一个没闭合的 :is( —— 整份 CSS 解析失败。 */
function splitTopLevel(sels, stats) {
  const out = []
  let depth = 0
  let cur = ''
  for (const ch of sels) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = '' } else cur += ch
  }
  out.push(cur)
  return out.map((s) => s.trim()).filter(Boolean)
}

function nextStructural(css, i) {
  let j = i
  while (j < css.length) {
    const ch = css[j]
    if (ch === '/' && css[j + 1] === '*') {
      const end = css.indexOf('*/', j + 2)
      j = end === -1 ? css.length : end + 2
      continue
    }
    if (ch === '"' || ch === "'") {
      const q = ch
      j++
      while (j < css.length && css[j] !== q) { if (css[j] === '\\') j++; j++ }
      j++
      continue
    }
    if (ch === '{' || ch === ';') return { brace: ch === '{' ? j : -1, semi: ch === ';' ? j : -1 }
    j++
  }
  return { brace: -1, semi: -1 }
}

function transform(css, stats, rules) {
  let out = ''
  let i = 0
  while (i < css.length) {
    const { brace, semi } = nextStructural(css, i)
    if (brace === -1 && semi === -1) { out += css.slice(i); break }
    if (brace === -1 || (semi !== -1 && semi < brace)) {
      out += css.slice(i, semi + 1)
      i = semi + 1
      continue
    }
    // 找配对的右括号
    let depth = 0
    let k = brace
    while (k < css.length) {
      if (css[k] === '{') depth++
      else if (css[k] === '}') { depth--; if (depth === 0) break }
      k++
    }
    const head = css.slice(i, brace)
    const bodyRaw = css.slice(brace + 1, k)
    const trimmedHead = head.trim()

    if (trimmedHead.startsWith('@')) {
      const nest = /^@(media|supports|layer|container|scope)\b/i.test(trimmedHead)
      out += head + '{' + (nest ? transform(bodyRaw, stats, rules) : bodyRaw) + '}'
    } else {
      const parts = splitTopLevel(trimmedHead)
      // 带函数伪类的选择器一律不参与删减：里面可能藏着主题条件，拆掉会留下半截语法
      const keep = parts.filter((s) => !isDead(s) || s.includes('('))
      if (keep.length === 0) {
        stats.removedRules++
        stats.removedParts += parts.length
      } else {
        if (keep.length !== parts.length) {
          stats.removedParts += parts.length - keep.length
          stats.trimmedRules++
        }
        out += head.slice(0, head.length - head.trimStart().length) + keep.join(', ') + '{' + bodyRaw + '}'
        rules.push({ sel: keep.join(', '), body: bodyRaw.trim() })
      }
    }
    i = k + 1
  }
  return out
}

const files = process.argv.slice(2)
if (!files.length) { console.error('用法: node scripts/clean-css.cjs <css> [css...]'); process.exit(1) }
for (const f of files) {
  const abs = path.resolve(f)
  const src = fs.readFileSync(abs, 'utf8')
  const stats = { removedRules: 0, trimmedRules: 0, removedParts: 0 }
  const rules = []
  const out = transform(src, stats, rules)
  const counts = new Map()
  for (const r of rules) {
    const key = r.sel + '||' + r.body
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const dup = [...counts.values()].reduce((n, v) => n + (v > 1 ? v - 1 : 0), 0)
  const imp = (out.match(/!important/g) || []).length
  fs.writeFileSync(abs, out, 'utf8')
  console.log(`${path.basename(abs)}: 规则 ${rules.length}, 删整条 ${stats.removedRules}, 剪片段 ${stats.removedParts}, 精确重复 ${dup}, !important ${imp}, ${src.length} → ${out.length} 字符`)
}
