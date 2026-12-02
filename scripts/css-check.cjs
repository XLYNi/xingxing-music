/*
 * 用 postcss 解析所有 CSS，把语法错误整理成可定位的列表，并让 CI 失败。
 * 确保 `npm run test` 不会在无参数时一个文件都不查、解析失败仍 exit 0 而空跑。
 */
const fs = require('fs')
const path = require('path')
const postcss = require('postcss')

function walkCss(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkCss(full, out)
    else if (entry.name.endsWith('.css')) out.push(full)
  }
  return out
}

const args = process.argv.slice(2)
const files = args.length ? args : walkCss(path.resolve(__dirname, '..', 'src'))

if (!files.length) {
  console.error('FAIL: 没有找到可检查的 CSS 文件')
  process.exit(1)
}

let failed = 0
// 存量债务上限：裸十六进制颜色与玻璃层数量只能降不能升。
// 目标是逐步换成语义 token；新代码不能再增加这些数值。
let hexColors = 0
let backdropFilters = 0
let transitionAll = 0
for (const f of files) {
  let css
  try {
    css = fs.readFileSync(f, 'utf8')
  } catch (e) {
    failed++
    console.error(`FAIL ${f}: 无法读取 ${e.message}`)
    continue
  }
  try {
    const root = postcss.parse(css, { from: f })
    const scan = css.replace(/\/\*[\s\S]*?\*\//g, '')
    hexColors += (scan.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length
    backdropFilters += (scan.match(/backdrop-filter\s*:/g) || []).length
    transitionAll += (scan.match(/transition\s*:\s*all\b/g) || []).length
    let rules = 0
    let important = 0
    root.walkRules((r) => {
      rules++
      r.walkDecls((d) => {
        if (d.important) important++
      })
    })
    console.log(`OK ${path.relative(process.cwd(), f)}: 规则 ${rules}, !important ${important}`)
  } catch (e) {
    failed++
    console.error(
      `FAIL ${path.relative(process.cwd(), f)}: ${e.name} ${e.reason} @ line ${e.line} col ${e.column}`,
    )
    const srcLine = String(e.source?.input || '').split('\n')[e.line - 1] || ''
    console.error('  ' + srcLine.trim().slice(0, 160))
  }
}

if (hexColors > 164) {
  failed++
  console.error(`FAIL: 裸十六进制颜色 ${hexColors} 处，超过存量上限 164；新颜色必须走 token`)
}
if (backdropFilters > 23) {
  failed++
  console.error(`FAIL: backdrop-filter ${backdropFilters} 处，超过存量上限 23；玻璃层只减不增`)
}
if (transitionAll > 0) {
  failed++
  console.error(`FAIL: transition: all 仍有 ${transitionAll} 处，必须写明确属性`)
}
if (failed) {
  console.error(`\n${failed} 个 CSS 文件解析失败`)
  process.exit(1)
}
console.log(`\n全部 ${files.length} 个 CSS 文件解析通过`)
