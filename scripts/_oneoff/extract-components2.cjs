/* 拆分第 4 步：ScenarioCard / EntryCard / ContentHead / Empty 搬到 components。
   收尾统一用"起点之后第一个顶格 '})'或'}'"，不猜后续注释。 */
const fs = require('fs')
const p = 'src/App.jsx'
let lines = fs.readFileSync(p, 'utf8').split('\n')
const findStart = (mark) => lines.findIndex((l) => l.startsWith(mark))
const findClose = (from, token) => {
  for (let i = from + 1; i < lines.length; i++) if (lines[i].trim() === token) return i
  return -1
}

// 1) ScenarioCard
let s = findStart('const ScenarioCard = memo(')
if (s < 0) throw new Error('ScenarioCard 缺失')
let e = findClose(s, '})')
if (e < 0) throw new Error('ScenarioCard 收尾缺失')
console.log('cut ScenarioCard', s + 1, '→', e + 1)
lines = lines.slice(0, s).concat(lines.slice(e + 1))

// 2) EntryCard（含前面一行注释）
s = findStart('// 入口卡片（我的收藏 / 热歌榜）')
if (s < 0) throw new Error('EntryCard 注释缺失')
e = findClose(s, '})')
if (e < 0) throw new Error('EntryCard 收尾缺失')
console.log('cut EntryCard', s + 1, '→', e + 1)
lines = lines.slice(0, s).concat(lines.slice(e + 1))

// 3) ContentHead + Empty（两个普通函数，收尾是 '}'）
s = findStart('function ContentHead(')
if (s < 0) throw new Error('ContentHead 缺失')
const sEmpty = findStart('function Empty(')
if (sEmpty < 0) throw new Error('Empty 缺失')
let e2 = sEmpty
while (e2 < lines.length && lines[e2].trim() !== '}') e2++
console.log('cut ContentHead+Empty', s + 1, '→', e2 + 1)
lines = lines.slice(0, s).concat(lines.slice(e2 + 1))

// 4) import
const anchor = findStart("import PlayAllButtons from './components/PlayAllButtons.jsx'")
lines.splice(anchor + 1, 0,
  "import ScenarioCard from './components/ScenarioCard.jsx'",
  "import { EntryCard, ContentHead, Empty } from './components/EntryCard.jsx'")

fs.writeFileSync(p, lines.join('\n'), 'utf8')
console.log('done, lines =', lines.length)
