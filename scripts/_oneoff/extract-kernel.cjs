/* 拆分第 8 步：播放内核（play/切歌/队列增删/播放全部/模式）整块搬到
   hooks/usePlaybackKernel.js —— 纯镜像搬迁，函数体一字不改，只换引用入口。
   resolveUrl 同时抽到 lib/resolveUrl.js。 */
const fs = require('fs')
const p = 'src/App.jsx'
let src = fs.readFileSync(p, 'utf8')

// 按「起点锚点 + 之后出现的终止锚点」切一段，保留起点之前的缩进原样
const cutRegion = (startAnchor, endAnchor, label) => {
  const s = src.indexOf(startAnchor)
  if (s < 0) throw new Error(label + ' 起点缺失')
  const e = src.indexOf(endAnchor, s)
  if (e < 0) throw new Error(label + ' 终止锚点缺失')
  const text = src.slice(s, e).replace(/\n+$/, '\n')
  src = src.slice(0, s) + src.slice(e)
  console.log(label, '→', text.split('\n').length, '行')
  return text
}

// ---- A. resolveUrl ----
const a = cutRegion(
  '  // ---------- 统一播放引擎：所有来源共用一条链路 ----------',
  '\n  // ---------- 续播 ----------',
  'resolveUrl',
)
const resolveLib = '/* 统一播放地址解析：所有音源共用一条链路。拆分第 8 步，纯搬运。 */\n' +
  "import { ElectronAPI } from './trackUtils.js'\n\n" +
  a.trim()
    .replace('// ---------- 统一播放引擎：所有来源共用一条链路 ----------', '')
    .replace('const resolveUrl = async (track) => {', 'export async function resolveUrl(track) {')
    .trim() + '\n'
fs.writeFileSync('src/lib/resolveUrl.js', resolveLib, 'utf8')

// ---- B. play / playAt / retryPlay ----
const b = cutRegion(
  '  // G-01/H-01/M-05：单向播放状态机。',
  '  // 最近播放写盘：从 setHistory 的 updater 里挪出来',
  'play/playAt/retryPlay',
)

// ---- C. 队列与切歌 ----
const c = cutRegion(
  '  // U2：从队列移除指定曲目；',
  '  // ---------- 导入 ----------',
  'queue + next/prev/toggle',
)

const hook = `/* 播放内核：状态机、切歌、队列增删、播放全部、模式联动。
   拆分第 8 步，从 App.jsx 整块镜像搬迁——函数体一字未改，
   依赖全部通过参数显式注入（ref 与 setter 都从 App 传进来），不靠闭包偷变量。 */
import { useCallback } from 'react'
import { baseKey, shuffledIndices } from '../lib/trackUtils.js'
import { resolveUrl } from '../lib/resolveUrl.js'

export default function usePlaybackKernel({
  audioRef, playTokenRef, failedTrackRef, restoreSeekRef,
  playlistRef, currentIndexRef, logicalIndexRef, bufferingRef,
  playContextRef, contextListsRef, shuffleBagRef,
  audioGraphRef, teardownEqRef, dragIndexRef, dragListIdRef,
  shuffle, playMode,
  setPlaylist, setCurrentIndex, setIsPlaying, setIsBuffering, setCurrentTime,
  setDuration, setPlayErr, setHistory, setPlayMode, setQueueSelected, setQueueSelectMode,
  moveTrackInPlaylist,
}) {
${b}${c}
  return {
    play, playAt, retryPlay,
    removeFromQueue, clearQueue, removeSelectedFromQueue, moveTrackInQueue,
    onDragStartStable, onDragEndStable, onDropQueue, onDropPlaylist,
    toggleQueueSelect, confirmRemoveFromQueue,
    enqueueTracks, addAndPlay, playAll, shuffleAll, playFromList,
    nextTrack, prevTrack, togglePlay,
  }
}
`
fs.writeFileSync('src/hooks/usePlaybackKernel.js', hook, 'utf8')

// ---- App.jsx 里换成 hook 调用 ----
const anchor = '  // 最近播放写盘：从 setHistory 的 updater 里挪出来'
const at = src.indexOf(anchor)
if (at < 0) throw new Error('插入锚点缺失')
const call = `  // ---------- 播放内核（hooks/usePlaybackKernel.js） ----------
  const {
    play, playAt, retryPlay,
    removeFromQueue, clearQueue, removeSelectedFromQueue, moveTrackInQueue,
    onDragStartStable, onDragEndStable, onDropQueue, onDropPlaylist,
    toggleQueueSelect, confirmRemoveFromQueue,
    enqueueTracks, addAndPlay, playAll, shuffleAll, playFromList,
    nextTrack, prevTrack, togglePlay,
  } = usePlaybackKernel({
    audioRef, playTokenRef, failedTrackRef, restoreSeekRef,
    playlistRef, currentIndexRef, logicalIndexRef, bufferingRef,
    playContextRef, contextListsRef, shuffleBagRef,
    audioGraphRef, teardownEqRef, dragIndexRef, dragListIdRef,
    shuffle, playMode,
    setPlaylist, setCurrentIndex, setIsPlaying, setIsBuffering, setCurrentTime,
    setDuration, setPlayErr, setHistory, setPlayMode, setQueueSelected, setQueueSelectMode,
    moveTrackInPlaylist,
  })

`
src = src.slice(0, at) + call + src.slice(at)

src = src.replace(
  "import usePlaybackRestore from './hooks/usePlaybackRestore.js'",
  "import usePlaybackRestore from './hooks/usePlaybackRestore.js'\nimport usePlaybackKernel from './hooks/usePlaybackKernel.js'",
)

fs.writeFileSync(p, src, 'utf8')
console.log('App.jsx lines =', src.split('\n').length)
