/* 拆分第 9 步：均衡器（Web Audio 三段 + 拆线重建）搬到 hooks/useEqualizer.js。
   镜像搬迁：逻辑一字不改，依赖参数注入。 */
const fs = require('fs')
const p = 'src/App.jsx'
let src = fs.readFileSync(p, 'utf8')

const s = src.indexOf('  // U15 均衡器：Web Audio 三段')
if (s < 0) throw new Error('EQ 起点缺失')
const e = src.indexOf('  // ---------- 全局键盘快捷键 ----------', s)
if (e < 0) throw new Error('EQ 终点缺失')
let body = src.slice(s, e)
src = src.slice(0, s) + src.slice(e)

// 转发引用那一行留在 App（它依赖 teardownEqRef 这个 App 级 ref）
if (!/teardownEqRef\.current = teardownEq/.test(body)) throw new Error('teardownEqRef 赋值行缺失')
body = body.replace(/[ \t]*teardownEqRef\.current = teardownEq\r?\n/, '')

const hook = `/* 均衡器：三段 BiquadFilter 接线 / 增益 / 拆线重建。
   拆分第 9 步，从 App.jsx 镜像搬迁——逻辑一字未改。

   要点（原注释保留）：createMediaElementSource 会永久接管 audio 元素，
   disconnect 也回不到原生输出，所以关闭 EQ 或切到在线源时必须销毁图，
   并用 key 重建一个全新的 <audio>。 */
import { useEffect, useRef, useCallback } from 'react'
import { flushSync } from 'react-dom'

export default function useEqualizer({
  audioRef, audioGraphRef, current,
  setEqBands, setEqOn, setPlayErr, setToast, setAudioEpoch,
}) {
${body}
  return { teardownEq, toggleEq, setEqGain }
}
`
fs.writeFileSync('src/hooks/useEqualizer.js', hook, 'utf8')

// App 里插 hook 调用（位置就在原 EQ 段所在处）
const at = src.indexOf('  // ---------- 全局键盘快捷键 ----------')
const call = `  // ---------- 均衡器（hooks/useEqualizer.js） ----------
  const { teardownEq, toggleEq, setEqGain } = useEqualizer({
    audioRef, audioGraphRef, current,
    setEqBands, setEqOn, setPlayErr, setToast, setAudioEpoch,
  })
  teardownEqRef.current = teardownEq   // N-P1-01：供内核在切在线源前拆线

`
src = src.slice(0, at) + call + src.slice(at)
src = src.replace(
  "import usePlaybackKernel from './hooks/usePlaybackKernel.js'",
  "import usePlaybackKernel from './hooks/usePlaybackKernel.js'\nimport useEqualizer from './hooks/useEqualizer.js'",
)
fs.writeFileSync(p, src, 'utf8')
console.log('App.jsx lines =', src.split('\n').length, '| hook lines =', hook.split('\n').length)
