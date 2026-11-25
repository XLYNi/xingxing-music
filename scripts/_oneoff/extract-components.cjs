/* 拆分第 3 步：把 TrackRow / PlayAllButtons 从 App.jsx 移出，改由 components 引入。
   全部按内容锚点定位，避免行号漂移。 */
const fs = require('fs')
const p = 'src/App.jsx'
let lines = fs.readFileSync(p, 'utf8').split('\n')
const idx = (mark) => lines.findIndex((l) => l.includes(mark))

// 1) TrackRow：注释块首行 → 比较器末行 + 收尾 "})"
const s1 = idx('列表行提到组件顶层')
const e1 = idx('&& a?.duration === b?.duration')
if (s1 < 0 || e1 < 0) throw new Error('TrackRow 锚点缺失')
if (lines[e1 + 1].trim() !== '})') throw new Error('TrackRow 收尾不是 })：' + lines[e1 + 1])
console.log('cut TrackRow', s1 + 1, '→', e1 + 2)
lines = lines.slice(0, s1).concat(lines.slice(e1 + 2))

// 2) PlayAllButtons：注释行 → 组件收尾 "}"（下一个顶格声明之前）
const s2 = idx('U11：列表页')
const e2 = idx('const toLocalTrack')
if (s2 < 0 || e2 < 0) throw new Error('PlayAllButtons 锚点缺失')
console.log('cut PlayAllButtons', s2 + 1, '→', e2)
lines = lines.slice(0, s2).concat(lines.slice(e2))

// 3) 补 import
const anchor = idx("from './lib/scenes.js'")
lines.splice(anchor + 1, 0,
  "import TrackRow from './components/TrackRow.jsx'",
  "import PlayAllButtons from './components/PlayAllButtons.jsx'")

fs.writeFileSync(p, lines.join('\n'), 'utf8')
console.log('done, lines =', lines.length)
