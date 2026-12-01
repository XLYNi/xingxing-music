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

if (failed) {
  console.error(`\n${failed} 个 CSS 文件解析失败`)
  process.exit(1)
}
console.log(`\n全部 ${files.length} 个 CSS 文件解析通过`)
