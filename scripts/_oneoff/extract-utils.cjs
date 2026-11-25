/* 一次性重构脚本：把 App.jsx 顶部的纯工具/常量搬到 lib/trackUtils.js 并换成 import。
   只做行区间替换，不动其余代码。执行后立即按 vite build 验证。 */
const fs = require('fs')
const p = 'src/App.jsx'
const lines = fs.readFileSync(p, 'utf8').split('\n')

const imp = [
  'import {',
  '  ElectronAPI, shuffledIndices, shuffleBagRef, PLATFORM, SOURCE_NAME, SOURCE_FILTER_ORDER,',
  '  LX_PLATFORMS, LX_BOARD_BADGE, LX_THEMES, heatRank, parseName, fmtTime, trackUid,',
  '  withListKey, baseKey, PLAY_MODES, TRANSPARENT_PIXEL, onImgError, artType,',
  "} from './lib/trackUtils.js'",
]

const out = lines.slice(0, 8).concat(imp, lines.slice(8, 10), lines.slice(103, 193), lines.slice(221))
fs.writeFileSync(p, out.join('\n'), 'utf8')
console.log('App.jsx 行数:', lines.length, '→', out.length)
