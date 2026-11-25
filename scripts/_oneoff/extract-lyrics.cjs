/* 拆分第 12 步：歌词（自动匹配 / 本地 .lrc / 手动换源 / 滚动定位 / 桌面歌词推送）
   搬到 hooks/useLyrics.js。镜像搬迁：逻辑一字不改。 */
const fs = require('fs')
const p = 'src/App.jsx'
let src = fs.readFileSync(p, 'utf8')

// 1) 把 hook 接管的状态声明从 App 里删掉（lyricOffset / desktopLyrics / showLyricDialog 留在 App）
const statePatterns = [
  /[ \t]*const \[lyrics, setLyrics\] = useState\(\[\]\)\r?\n/,
  /[ \t]*const \[lyricOverride, setLyricOverride\] = useState\(null\)\r?\n/,
  /[ \t]*const \[lyricSearchKw, setLyricSearchKw\] = useState\(''\)\r?\n/,
  /[ \t]*const \[lyricCandidates, setLyricCandidates\] = useState\(\[\]\)\r?\n/,
  /[ \t]*const \[lyricSearching, setLyricSearching\] = useState\(false\)\r?\n/,
  /[ \t]*const \[lyricMsg, setLyricMsg\] = useState\(''\)\r?\n/,
]
for (const re of statePatterns) {
  if (!re.test(src)) throw new Error('状态行缺失: ' + re.source)
  src = src.replace(re, '')
}

// 2) 切出歌词整段
const s = src.indexOf('  // ---------- 歌词：QQ / 落雪（腾讯·网易·酷我·酷狗）均提供 ----------')
if (s < 0) throw new Error('歌词起点缺失')
const e = src.indexOf('  // ---------- 音频事件（hooks/useAudioEvents.js） ----------', s)
if (e < 0) throw new Error('歌词终点缺失')
const body = src.slice(s, e).replace(/\n+$/, '\n')
src = src.slice(0, s) + src.slice(e)

const hook = `/* 歌词：按当前曲目自动匹配（QQ / 落雪 / 汽水 / 网易云）、本地 .lrc 手动加载、
   跨平台换源、当前行索引与滚动定位、桌面歌词浮窗推送。
   拆分第 12 步，从 App.jsx 镜像搬迁——逻辑一字未改。

   保留的关键行为：
   - P2-13 手动歌词优先，切歌时自动回落到在线匹配；
   - P1-02 前奏段（还没到第一行）返回 -1，不误高亮第一行；U14 叠加时间轴偏移；
   - P2-03 桌面歌词只在歌词/索引/播放态变化时推送，避免整份歌词反复序列化。 */
import { useState, useEffect, useLayoutEffect } from 'react'
import { ElectronAPI, SOURCE_NAME } from '../lib/trackUtils.js'
import { parseLrc } from '../lib/trackParse.js'

export default function useLyrics({
  current, currentTime, lyricOffset, view, lyricRef, desktopLyrics, isPlaying, setShowLyricDialog,
}) {
  const [lyrics, setLyrics] = useState([])
  const [lyricOverride, setLyricOverride] = useState(null)
  const [lyricSearchKw, setLyricSearchKw] = useState('')
  const [lyricCandidates, setLyricCandidates] = useState([])
  const [lyricSearching, setLyricSearching] = useState(false)
  const [lyricMsg, setLyricMsg] = useState('')

${body}
  return {
    lyrics, lyricOverride, lyricMsg, lyricSearching, lyricCandidates, lyricSearchKw,
    setLyricMsg, setLyricSearchKw, setLyricCandidates,
    loadLocalLyric, searchLyricCandidates, applyLyricCandidate, resetLyricOverride,
    lyricTime, currentLyricIndex,
  }
}
`
fs.writeFileSync('src/hooks/useLyrics.js', hook, 'utf8')

// 3) App 里插 hook 调用
const at = src.indexOf('  // ---------- 音频事件（hooks/useAudioEvents.js） ----------')
const call = `  // ---------- 歌词（hooks/useLyrics.js） ----------
  const {
    lyrics, lyricOverride, lyricMsg, lyricSearching, lyricCandidates, lyricSearchKw,
    setLyricMsg, setLyricSearchKw, setLyricCandidates,
    loadLocalLyric, searchLyricCandidates, applyLyricCandidate, resetLyricOverride,
    lyricTime, currentLyricIndex,
  } = useLyrics({
    current, currentTime, lyricOffset, view, lyricRef, desktopLyrics, isPlaying, setShowLyricDialog,
  })

`
src = src.slice(0, at) + call + src.slice(at)
src = src.replace(
  "import useSystemMedia from './hooks/useSystemMedia.js'",
  "import useSystemMedia from './hooks/useSystemMedia.js'\nimport useLyrics from './hooks/useLyrics.js'",
)
fs.writeFileSync(p, src, 'utf8')
console.log('App.jsx lines =', src.split('\n').length, '| hook lines =', hook.split('\n').length)
