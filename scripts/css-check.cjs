/* 用 postcss 真解析一遍三份 CSS，把语法错误打成可定位的列表（审查修复后的自检） */
const fs = require('fs')
const postcss = require('postcss')

for (const f of process.argv.slice(2)) {
  const css = fs.readFileSync(f, 'utf8')
  try {
    const root = postcss.parse(css, { from: f })
    let rules = 0
    let important = 0
    root.walkRules((r) => {
      rules++
      r.walkDecls((d) => { if (d.important) important++ })
    })
    console.log(`OK ${f}: 规则 ${rules}, !important ${important}`)
  } catch (e) {
    console.log(`FAIL ${f}: ${e.name} ${e.reason} @ line ${e.line} col ${e.column}`)
    console.log('  ' + String(e.source?.input || '').slice(0, 0))
  }
}
