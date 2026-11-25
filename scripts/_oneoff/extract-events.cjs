/* 拆分第 11 步：
   ① 音频事件 + 音量/静音/倍速绑定 + 睡眠定时 → hooks/useAudioEvents.js
   ② 托盘/媒体键/托盘状态/MediaSession → hooks/useSystemMedia.js
   镜像搬迁：逻辑一字不改，依赖参数注入。 */
const fs = require('fs')
const p = 'src/App.jsx'
let src = fs.readFileSync(p, 'utf8')

const cutRegion = (startAnchor, endAnchor, label) => {
  const s = src.indexOf(startAnchor)
  if (s < 0) throw new Error(label + ' 起点缺失')
  const e = src.indexOf(endAnchor, s)
  if (e < 0) throw new Error(label + ' 终点缺失')
  const text = src.slice(s, e).replace(/\n+$/, '\n')
  src = src.slice(0, s) + src.slice(e)
  console.log(label, '→', text.split('\n').length, '行')
  return text
}

const a = cutRegion(
  '  // ---------- 音频事件 ----------',
  '  // ---------- 均衡器（hooks/useEqualizer.js） ----------',
  '音频事件+睡眠定时',
)

const b = cutRegion(
  '  // ---------- 系统集成：托盘/媒体键/缩略图按钮 → 渲染层控制 ----------',
  '  const seek = (e) => {',
  '系统集成/MediaSession',
)

const hookA = `/* 音频事件与播放状态绑定：progress/meta/ended/pause/play、音量静音倍速应用、睡眠定时。
   拆分第 11 步，从 App.jsx 镜像搬迁——逻辑一字未改。

   保留的关键行为：
   - P1-16 指针在进度条外释放也要复位 seekingRef；
   - N-P1-01 audioEpoch 变化（EQ 拆线重建元素）后必须重新绑定全部监听；
   - P1-10 单曲循环 play() 可能被音频焦点抢占 reject，必须 catch。 */
import { useEffect } from 'react'

export default function useAudioEvents({
  audioRef, seekingRef, sleepEndRef,
  volume, muted, playbackRate, sleepMinutes, audioEpoch,
  repeat, nextTrack,
  setIsPlaying, setCurrentTime, setDuration, setSleepLeft, setSleepMinutes,
}) {
${a}
}
`
fs.writeFileSync('src/hooks/useAudioEvents.js', hookA, 'utf8')

const hookB = `/* 系统集成：托盘 / 媒体键 / 缩略图按钮、托盘标题同步、Windows SMTC（Media Session）。
   拆分第 11 步，从 App.jsx 镜像搬迁——逻辑一字未改。 */
import { useEffect } from 'react'
import { ElectronAPI, artType } from '../lib/trackUtils.js'

export default function useSystemMedia({ audioRef, isPlaying, current, togglePlay, nextTrack, prevTrack, setIsPlaying }) {
${b}
}
`
fs.writeFileSync('src/hooks/useSystemMedia.js', hookB, 'utf8')

// App 里插两个 hook 调用
const eqAnchor = '  // ---------- 均衡器（hooks/useEqualizer.js） ----------'
const callA = `  // ---------- 音频事件（hooks/useAudioEvents.js） ----------
  useAudioEvents({
    audioRef, seekingRef, sleepEndRef,
    volume, muted, playbackRate, sleepMinutes, audioEpoch,
    repeat, nextTrack,
    setIsPlaying, setCurrentTime, setDuration, setSleepLeft, setSleepMinutes,
  })

`
src = src.slice(0, src.indexOf(eqAnchor)) + callA + src.slice(src.indexOf(eqAnchor))

const seekAnchor = '  const seek = (e) => {'
const callB = `  // ---------- 系统集成（hooks/useSystemMedia.js） ----------
  useSystemMedia({ audioRef, isPlaying, current, togglePlay, nextTrack, prevTrack, setIsPlaying })

`
src = src.slice(0, src.indexOf(seekAnchor)) + callB + src.slice(src.indexOf(seekAnchor))

src = src.replace(
  "import useSearch from './hooks/useSearch.js'",
  "import useSearch from './hooks/useSearch.js'\nimport useAudioEvents from './hooks/useAudioEvents.js'\nimport useSystemMedia from './hooks/useSystemMedia.js'",
)
fs.writeFileSync(p, src, 'utf8')
console.log('App.jsx lines =', src.split('\n').length)
