/* 拆分第 5 步：parseLrc / toLocalTrack / cleanTitle / toOnlineTrack 搬到 lib/trackParse.js */
const fs = require('fs')
const p = 'src/App.jsx'
let src = fs.readFileSync(p, 'utf8')

// 1) parseLrc：从函数头到其收尾顶格 '}'
const s = src.indexOf('function parseLrc(lrc) {')
if (s < 0) throw new Error('parseLrc 缺失')
const sortAt = src.indexOf('return result.sort((a, b) => a.time - b.time)', s)
if (sortAt < 0) throw new Error('parseLrc sort 缺失')
const close1 = src.indexOf('\n}', sortAt)
if (close1 < 0) throw new Error('parseLrc 收尾缺失')
src = src.slice(0, s) + src.slice(close1 + 3)

// 2) toLocalTrack ... toOnlineTrack 整块
const s2 = src.indexOf('const toLocalTrack = (f) =>')
if (s2 < 0) throw new Error('toLocalTrack 缺失')
const appAt = src.indexOf('export default function App()', s2)
if (appAt < 0) throw new Error('App 入口缺失')
const close2 = src.lastIndexOf('\n}', appAt)
if (close2 < s2) throw new Error('toOnlineTrack 收尾缺失')
src = src.slice(0, s2) + src.slice(close2 + 3)

// 3) import
const anchor = "import TrackRow from './components/TrackRow.jsx'"
if (src.indexOf(anchor) < 0) throw new Error('import 锚点缺失')
src = src.replace(anchor, "import { parseLrc, toLocalTrack, cleanTitle, toOnlineTrack } from './lib/trackParse.js'\n" + anchor)

fs.writeFileSync(p, src, 'utf8')
console.log('ok, lines =', src.split('\n').length)
