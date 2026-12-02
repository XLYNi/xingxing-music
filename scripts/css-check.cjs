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
const tokensFile = path.resolve(__dirname, '..', 'src', 'design', 'tokens.css')

if (!files.length) {
  console.error('FAIL: 没有找到可检查的 CSS 文件')
  process.exit(1)
}

let failed = 0
// 组件 CSS 不允许出现裸十六进制颜色；tokens.css 是唯一允许定义颜色值的地方。
// `backdrop-filter: none` 是显式关闭（常用于阻止继承），不算玻璃层；
// `-webkit-` 前缀在 Chromium 140 已无必要，单独禁止，避免同一层被重复计数。
let hexColors = 0
let tokenHexColors = 0
let activeBackdropFilters = 0
let prefixedBackdropFilters = 0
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
    const fileHexColors = (scan.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length
    if (path.resolve(f) === tokensFile) tokenHexColors += fileHexColors
    else hexColors += fileHexColors
    activeBackdropFilters += (scan.match(/(?<!-webkit-)backdrop-filter\s*:(?!\s*none\b)/g) || []).length
    prefixedBackdropFilters += (scan.match(/-webkit-backdrop-filter\s*:/g) || []).length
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

if (hexColors > 0) {
  failed++
  console.error(`FAIL: 组件 CSS 仍有 ${hexColors} 处裸十六进制颜色；颜色必须走 token（tokens.css 除外）`)
}
if (tokenHexColors > 0) {
  console.log(`INFO: tokens.css 内含 ${tokenHexColors} 处颜色定义，作为唯一颜色源允许保留`)
}
if (activeBackdropFilters > 9) {
  failed++
  console.error(`FAIL: 活动 backdrop-filter ${activeBackdropFilters} 处，超过存量上限 9；玻璃层只减不增`)
}
if (prefixedBackdropFilters > 0) {
  failed++
  console.error(`FAIL: 仍有 ${prefixedBackdropFilters} 处 -webkit-backdrop-filter；Electron 45 不需要前缀`)
}
if (transitionAll > 0) {
  failed++
  console.error(`FAIL: transition: all 仍有 ${transitionAll} 处，必须写明确属性`)
}
if (failed) {
  console.error(`\nCSS 检查未通过：${failed} 项`)
  process.exit(1)
}
console.log(`\n全部 ${files.length} 个 CSS 文件检查通过`)
