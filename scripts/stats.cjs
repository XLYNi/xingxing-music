/*
 * 规模统计：给 README 与架构文档提供唯一口径，避免手写行数随代码漂移。
 *
 * 行数按 `wc -l` 口径（末尾换行不算一行），只统计实现文件（跳过 .d.ts 类型声明）；
 * electron 侧另外排除两份第三方 LX 脚本——它们是上游产物，改动不反映本项目规模。
 * 用法：`npm run stats`，输出一张 Markdown 表格，可直接粘进文档。
 */
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const SKIP_DIRS = new Set(['node_modules'])
// 第三方落雪内核与星海音源脚本不参与统计：它们是上游产物，改动不反映本项目规模。
const EXCLUDE_FILES = new Set(['CCNET.js'])
const EXCLUDE_PREFIX = 'xinghai-'

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

/** @param {string} file */
function countLines(file) {
  const text = fs.readFileSync(file, 'utf8')
  return text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length
}

/** @param {string} dir @param {(file: string) => boolean} filter */
function measure(dir, filter) {
  const files = walk(path.join(root, dir)).filter(filter)
  return { files: files.length, lines: files.reduce((sum, file) => sum + countLines(file), 0) }
}

const isCode = (file) => /\.(cjs|js|jsx|mjs|ts|tsx)$/.test(file) && !file.endsWith('.d.ts')
const isCss = (file) => file.endsWith('.css')
const isThirdParty = (file) =>
  EXCLUDE_FILES.has(path.basename(file)) || path.basename(file).startsWith(EXCLUDE_PREFIX)

const rows = [
  ['`src`（js/jsx/ts，不含 .d.ts）', measure('src', isCode)],
  ['`src` CSS', measure('src', isCss)],
  ['`src/legacy` CSS', measure('src/legacy', isCss)],
  ['`src/design` CSS', measure('src/design', isCss)],
  ['`electron`（不含 .d.ts / 第三方 LX 脚本）', measure('electron', (f) => isCode(f) && !isThirdParty(f))],
  ['`test/*.test.mjs`', measure('test', (f) => f.endsWith('.test.mjs'))],
  ['`test/ui/*.test.jsx`', measure('test/ui', (f) => f.endsWith('.test.jsx'))],
]

const fmt = (n) => n.toLocaleString('en-US')
console.log('| 范围 | 文件 | 行数 |')
console.log('| --- | --- | --- |')
for (const [label, { files, lines }] of rows) {
  console.log(`| ${label} | ${files} | ${fmt(lines)} |`)
}
console.log(`| \`src/App.jsx\` | 1 | ${fmt(countLines(path.join(root, 'src/App.jsx')))} |`)
