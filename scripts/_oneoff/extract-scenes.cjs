/* 拆分第 2 步：把场景文案常量整段搬到 lib/scenes.js，App.jsx 只留 import。 */
const fs = require('fs')
const p = 'src/App.jsx'
const lines = fs.readFileSync(p, 'utf8').split('\n')

// 校验锚点，避免行号漂移后误删别的东西
const okA = lines[141].includes('场景卡各自用独立 bagKey')
const okB = lines[196].trim() === ']' && lines[197].startsWith('const ScenarioCard')
if (!okA || !okB) {
  console.error('锚点不匹配，放弃：', lines[141], '|', lines[196], '|', lines[197])
  process.exit(1)
}

const imp = [
  'import {',
  '  SHUFFLE_LIST_IDS, RECOMMEND_SCENES, RADIO_SCENES, HEARTBEAT_SCENES, ROAMING_SCENES,',
  '  RADAR_NETEASE_SCENES, QISHUI_FEED_SCENES, QISHUI_SCENE_SCENES,',
  "} from './lib/scenes.js'",
]

const out = lines.slice(0, 13).concat(imp, lines.slice(13, 141), lines.slice(197))
fs.writeFileSync(p, out.join('\n'), 'utf8')
console.log('App.jsx 行数:', lines.length, '→', out.length)
