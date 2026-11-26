/* 续播现场：恢复 / 落盘 / 节流 / 退出兜底，全部集中在这里。
   拆分第 7 步：从 App.jsx 抽出的播放内核第一块（只搬运，不改语义）。

   设计说明：内核仍是单实例（audio 元素、队列 ref、上下文 ref 都还是 App 里的同一个对象），
   本 hook 只接管"读写磁盘"这一条生命周期，通过显式参数接收 ref 和 setter，
   不搞闭包穿透，便于逐个核对。 */
import { useCallback, useEffect, useRef } from 'react'
import { ElectronAPI, PLAY_MODES } from '../lib/trackUtils.js'
import { buildSnapshot, savedTime, snapshotFingerprint } from '../lib/playbackSnapshot.js'

export default function usePlaybackRestore({
  audioRef, playlistRef, currentIndexRef, logicalIndexRef, restoreSeekRef,
  playContextRef, restoredRef, shuffleBagRef,
  volume, muted, playMode, playbackRate, lyricOffset,
  playlist, currentIndex, isPlaying,
  setPlaylist, setCurrentIndex, setVolume, setMuted, setPlayMode, setPlaybackRate,
  setLyricOffset, setCurrentTime,
}) {
  const lastSavedRef = useRef('')
  /* 音量/静音/模式/倍速/歌词偏移只作为"快照内容"存在，不参与 persistPlayback 的依赖：
     它们如果进依赖，回调每次改音量都换身份 → 下面"队列/索引变化即强写"的 effect
     也会跟着每次重建并强写一遍，拖音量滑杆就变成每帧整份落盘。 */
  const liveRef = useRef({})
  liveRef.current = { volume, muted, playMode, playbackRate, lyricOffset }

  // ---------- 落盘 ----------
  const persistPlayback = useCallback((stateOverride, force) => {
    if (!restoredRef.current) return
    const api = ElectronAPI()
    if (!api?.savePlaybackState) return
    const s = stateOverride || buildSnapshot({
      playlist: playlistRef.current,
      currentIndex: currentIndexRef.current,
      currentTime: savedTime(audioRef.current, restoreSeekRef.current),
      ...liveRef.current,
      ctx: playContextRef.current,
      bag: shuffleBagRef,
    })
    const fingerprint = snapshotFingerprint(s)
    if (!stateOverride && !force && fingerprint === lastSavedRef.current) return
    lastSavedRef.current = fingerprint
    api.savePlaybackState(s).catch?.(() => {})
  }, [audioRef, playlistRef, currentIndexRef, restoreSeekRef, playContextRef, restoredRef, shuffleBagRef])

  // ---------- 恢复：只读回状态，不自动出声 ----------
  // 队列/曲目/进度/音量/模式/倍速全部还原，用户点一下播放键即从断点续上
  // （在线签名常过期，自动解析只会在后台报红字，体验更差）。
  useEffect(() => {
    const api = ElectronAPI()
    if (!api?.loadPlaybackState) { restoredRef.current = true; return }
    let cancelled = false
    api.loadPlaybackState().then((s) => {
      if (cancelled || !s) { restoredRef.current = true; return }
      try {
        if (Array.isArray(s.playlist)) {
          playlistRef.current = s.playlist
          setPlaylist(s.playlist)
        }
        const idx = Number.isInteger(s.currentIndex) && s.currentIndex >= 0 && s.currentIndex < (s.playlist?.length || 0)
          ? s.currentIndex : -1
        if (idx >= 0) {
          currentIndexRef.current = idx
          logicalIndexRef.current = idx
          setCurrentIndex(idx)
        }
        const t = Number(s.currentTime) || 0
        restoreSeekRef.current = t
        if (t > 0) setCurrentTime(t)
        if (typeof s.volume === 'number') setVolume(s.volume)
        if (typeof s.muted === 'boolean') setMuted(s.muted)
        if (PLAY_MODES[s.playMode]) setPlayMode(s.playMode)
        if (typeof s.playbackRate === 'number') setPlaybackRate(s.playbackRate)
        if (typeof s.lyricOffset === 'number') setLyricOffset(s.lyricOffset)
        if (s.playContext && typeof s.playContext === 'object') {
          playContextRef.current = {
            list: Array.isArray(s.playContext.list) && s.playContext.list.length ? s.playContext.list : (s.playlist || []),
            ctxId: s.playContext.ctxId || '', id: s.playContext.id || '',
            random: !!s.playContext.random, bagKey: s.playContext.bagKey || '',
          }
        }
        if (s.shuffleBag && Array.isArray(s.shuffleBag.order)) {
          shuffleBagRef.key = s.shuffleBag.key || ''
          shuffleBagRef.order = s.shuffleBag.order
          shuffleBagRef.pos = Number.isInteger(s.shuffleBag.pos) ? s.shuffleBag.pos : -1
        }
      } catch (_) { /* 坏数据直接忽略，按全新会话处理 */ }
      restoredRef.current = true
    }).catch(() => { restoredRef.current = true })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---------- 自动保存 ----------
  // 离散状态（队列/索引/模式/音量等）变化时立即保存；进度按 15s 节流。
  // 队列/索引这两项必须 force：指纹只拿 id 做摘要，拖动排序这类"同集合不同顺序"
  // 的变化不该指望它判出来，引用一变就直接写。
  useEffect(() => { persistPlayback(undefined, true) }, [persistPlayback, playlist, currentIndex])
  useEffect(() => {
    if (!isPlaying) return
    const id = setInterval(() => persistPlayback(), 15000)
    return () => clearInterval(id)
  }, [persistPlayback, isPlaying])

  // ---------- 切后台 / 关窗兜底 ----------
  useEffect(() => {
    // 退出/切后台必须强制写：脏检查按 10 秒粒度比进度，正常关窗时最后几秒的断点不能被跳过
    const flush = () => persistPlayback(undefined, true)
    const onHide = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [persistPlayback])

  return { persistPlayback }
}
