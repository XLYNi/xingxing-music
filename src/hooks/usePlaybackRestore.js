/*
 * 续播现场：恢复 / 落盘 / 节流 / 退出兜底，全部集中在这里。不改语义）。设计说明：内核仍是单实例（audio 元素、队列 ref、上下文 ref 都还是 App 里的同一个对象），本 hook
 * 只接管"读写磁盘"这一条生命周期，通过显式参数接收 ref 和 setter，不搞闭包穿透，便于逐个核对。
 */
import { useCallback, useEffect, useRef } from 'react'
import { ElectronAPI, PLAY_MODES } from '../lib/trackUtils.js'
import { buildSnapshot, savedTime, snapshotFingerprint } from '../lib/playbackSnapshot.js'
import { errorText } from '../lib/errorText.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {{ list?: Track[], ctxId?: string, id?: string, random?: boolean, bagKey?: string }} PlayContext */
/** @typedef {{ key: string, signature?: string, order: number[], pos: number, history?: number[] }} ShuffleBag */
/**
 * @typedef {Object} StoredPlaybackState
 * @property {Track[]} [playlist]
 * @property {Track[]} [queue]
 * @property {number} [currentIndex]
 * @property {number} [currentTime]
 * @property {number} [volume]
 * @property {boolean} [muted]
 * @property {string} [playMode]
 * @property {number} [playbackRate]
 * @property {PlayContext} [playContext]
 * @property {{ key?: string, order?: number[], pos?: number }} [shuffleBag]
 */
/**
 * @typedef {{
 *   audioRef: { current: HTMLAudioElement | null },
 *   playlistRef: { current: Track[] },
 *   currentIndexRef: { current: number },
 *   restoreSeekRef: import('react').MutableRefObject<number>,
 *   playContextRef: import('react').MutableRefObject<PlayContext>,
 *   restoredRef: import('react').MutableRefObject<boolean>,
 *   shuffleBagRef: ShuffleBag,
 *   volume: number,
 *   muted: boolean,
 *   playMode: string,
 *   playbackRate: number,
 *   playlist: Track[],
 *   currentIndex: number,
 *   isPlaying: boolean,
 *   audioEpoch: number,
 *   settingsReady: boolean,
 *   restoreSession: boolean | undefined,
 *   defaultPlayMode: string | undefined,
 *   setPlaylist: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setCurrentIndex: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setVolume: (value: number) => void,
 *   setMuted: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setPlayMode: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setPlaybackRate: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setCurrentTime: (value: number) => void,
 * }} PlaybackRestoreArgs
 */

/* 写盘失败后的退避：5s 起步、指数增长、60s 封顶。抽成纯函数便于单测。 */
/** @param {number} failCount */
export function saveRetryDelay(failCount) {
  const n = Math.max(1, Math.floor(Number(failCount) || 1))
  return Math.min(60000, 5000 * 2 ** (n - 1))
}

/** @param {PlaybackRestoreArgs} args */
export default function usePlaybackRestore({
  audioRef,
  playlistRef,
  currentIndexRef,
  restoreSeekRef,
  playContextRef,
  restoredRef,
  shuffleBagRef,
  volume,
  muted,
  playMode,
  playbackRate,
  playlist,
  currentIndex,
  isPlaying,
  audioEpoch,
  settingsReady,
  restoreSession,
  defaultPlayMode,
  setPlaylist,
  setCurrentIndex,
  setVolume,
  setMuted,
  setPlayMode,
  setPlaybackRate,
  setCurrentTime,
}) {
  const lastSavedRef = useRef('')
  /* 写盘失败后指数退避，别让 15s 定时器在磁盘满/只读时无限重试同一份快照。队列/索引/退出等显式 force 仍然立即尝试，不受退避限制。 */
  const saveFailRef = useRef(0)
  const retryAtRef = useRef(0)
  /*
   * 音量/静音/模式/倍速/歌词偏移只作为"快照内容"存在，不参与 persistPlayback 的依赖：它们如果进依赖，回调每次改音量都换身份 → 下面"队列/索引变化即强写"的 effect
   * 也会跟着每次重建并强写一遍，拖音量滑杆就变成每帧整份落盘。
   */
  /** @type {import('react').MutableRefObject<{ volume: number, muted: boolean, playMode: string, playbackRate: number }>} */
  const liveRef = useRef(
    /** @type {{ volume: number, muted: boolean, playMode: string, playbackRate: number }} */ ({}),
  )
  liveRef.current = { volume, muted, playMode, playbackRate }

  // ---------- 落盘 ----------
  /** @type {(stateOverride?: ReturnType<typeof buildSnapshot>, force?: boolean) => void} */
  const persistPlayback = useCallback(
    (stateOverride, force) => {
      if (!restoredRef.current) return
      const api = ElectronAPI()
      if (!api?.savePlaybackState) return
      if (!stateOverride && !force && Date.now() < retryAtRef.current) return
      const s =
        stateOverride ||
        buildSnapshot({
          playlist: playlistRef.current,
          currentIndex: currentIndexRef.current,
          currentTime: savedTime(audioRef.current, restoreSeekRef.current),
          ...liveRef.current,
          lyricOffset: 0,
          ctx: playContextRef.current,
          bag: shuffleBagRef,
        })
      const fingerprint = snapshotFingerprint(s)
      if (!stateOverride && !force && fingerprint === lastSavedRef.current) return
      // 只在真正写成功后更新指纹；写失败（磁盘满/权限）下次仍会重试。
      // 主进程现在返回 {ok,msg}，不能把“invoke resolve”当成“落盘成功”。
      Promise.resolve(api.savePlaybackState(s))
        .then((res) => {
          if (res?.ok) {
            lastSavedRef.current = fingerprint
            saveFailRef.current = 0
            retryAtRef.current = 0
          } else {
            saveFailRef.current += 1
            retryAtRef.current = Date.now() + saveRetryDelay(saveFailRef.current)
            console.error('[星星Music] 播放状态未保存:', res?.msg || '写入失败')
          }
        })
        .catch((e) => {
          saveFailRef.current += 1
          retryAtRef.current = Date.now() + saveRetryDelay(saveFailRef.current)
          console.error('[星星Music] 播放状态保存失败:', errorText(e))
        })
    },
    [audioRef, playlistRef, currentIndexRef, restoreSeekRef, playContextRef, restoredRef, shuffleBagRef],
  )

  // 退出时普通异步 invoke 可能来不及：同步通道把最后现场直接塞给主进程落盘
  const flushNow = useCallback(() => {
    if (!restoredRef.current) return
    const api = ElectronAPI()
    const s = buildSnapshot({
      playlist: playlistRef.current,
      currentIndex: currentIndexRef.current,
      currentTime: savedTime(audioRef.current, restoreSeekRef.current),
      ...liveRef.current,
      lyricOffset: 0,
      ctx: playContextRef.current,
      bag: shuffleBagRef,
    })
    try {
      if (api?.savePlaybackStateNow) api.savePlaybackStateNow(s)
      else api?.savePlaybackState?.(s)?.catch?.(() => {})
    } catch (_) {}
  }, [audioRef, playlistRef, currentIndexRef, restoreSeekRef, playContextRef, restoredRef, shuffleBagRef])

  // ---------- 恢复：只读回状态，不自动出声 ----------
  // 队列/曲目/进度/音量/模式/倍速全部还原，用户点一下播放键即从断点续上
  // （在线签名常过期，自动解析只会在后台报红字，体验更差）。
  useEffect(() => {
    // 等主进程设置读回再决定是否恢复；否则“关闭启动恢复”会晚一步生效。
    if (!settingsReady || restoredRef.current) return
    const api = ElectronAPI()
    if (!api?.loadPlaybackState) {
      restoredRef.current = true
      return
    }
    let cancelled = false
    const shouldRestore = restoreSession !== false
    // IPC 回来前用户可能已经点了一首歌。记下恢复开始时的队列/索引，若期间被用户改过，就只恢复音量等偏好，不覆盖用户刚建立的播放现场。
    const initialList = playlistRef.current
    const initialIndex = currentIndexRef.current
    api
      .loadPlaybackState()
      .then((raw) => {
        const s = /** @type {StoredPlaybackState | null} */ (raw)
        const mode = defaultPlayMode
        if (cancelled || !s) {
          if (mode && /** @type {Record<string, unknown>} */ (PLAY_MODES)[mode]) setPlayMode(mode)
          restoredRef.current = true
          return
        }
        const userActed = playlistRef.current !== initialList || currentIndexRef.current !== initialIndex
        try {
          const savedList = Array.isArray(s.playlist) ? s.playlist : Array.isArray(s.queue) ? s.queue : null
          if (shouldRestore && savedList && !userActed) {
            // 续播文件可能被手改/截断：过滤掉 null / 无 key 的条目，防止整列渲染崩溃
            const list = savedList.filter(
              (t) => t && typeof t === 'object' && typeof t.key === 'string' && t.key,
            )
            setPlaylist(list)
          }
          if (shouldRestore && !userActed) {
            const listLen = playlistRef.current?.length || 0
            const savedIndex = s.currentIndex
            const idx =
              typeof savedIndex === 'number' &&
              Number.isInteger(savedIndex) &&
              savedIndex >= 0 &&
              savedIndex < listLen
                ? savedIndex
                : -1
            setCurrentIndex(idx)
            // Infinity/NaN/负数都不能进 currentTime，否则进度条与 seek 会永久异常。
            // 当前曲索引无效时不能保留断点：否则 togglePlay 会从第一首起播却套上
            // 上一首歌的进度，出现一打开就跳到中段的情况。
            const rawTime = Number(s.currentTime)
            const t = idx >= 0 && Number.isFinite(rawTime) ? Math.max(0, rawTime) : 0
            restoreSeekRef.current = t
            if (t > 0) setCurrentTime(t)
            else setCurrentTime(0)
            if (s.playContext && typeof s.playContext === 'object') {
              const ctxList = Array.isArray(s.playContext.list)
                ? s.playContext.list.filter(
                    (x) => x && typeof x === 'object' && typeof x.key === 'string' && x.key,
                  )
                : []
              playContextRef.current = {
                list: ctxList.length ? ctxList : playlistRef.current || [],
                ctxId: typeof s.playContext.ctxId === 'string' ? s.playContext.ctxId : '',
                id: typeof s.playContext.id === 'string' ? s.playContext.id : '',
                random: s.playContext.random === true,
                bagKey: typeof s.playContext.bagKey === 'string' ? s.playContext.bagKey : '',
              }
            }
            if (s.shuffleBag && Array.isArray(s.shuffleBag.order)) {
              const order = s.shuffleBag.order.filter((x) => Number.isInteger(x) && x >= 0 && x < listLen)
              shuffleBagRef.key = typeof s.shuffleBag.key === 'string' ? s.shuffleBag.key : ''
              // 洗牌袋 order 存的是数字下标，过滤字符串会把整袋清空。
              shuffleBagRef.order = order
              const savedPos = s.shuffleBag.pos
              const pos = typeof savedPos === 'number' && Number.isInteger(savedPos) ? savedPos : -1
              shuffleBagRef.pos = pos >= 0 && pos < order.length ? pos : -1
              shuffleBagRef.history = []
            }
          }
          // 偏好项与当前曲目无关，即使用户抢先点了歌也照常恢复。
          if (typeof s.volume === 'number' && Number.isFinite(s.volume))
            setVolume(Math.min(1, Math.max(0, s.volume)))
          if (typeof s.muted === 'boolean') setMuted(s.muted)
          if (shouldRestore && /** @type {Record<string, unknown>} */ (PLAY_MODES)[s.playMode || ''])
            setPlayMode(s.playMode || '')
          else if (!shouldRestore && mode && /** @type {Record<string, unknown>} */ (PLAY_MODES)[mode])
            setPlayMode(mode)
          if (typeof s.playbackRate === 'number' && Number.isFinite(s.playbackRate))
            setPlaybackRate(Math.min(2, Math.max(0.5, s.playbackRate)))
        } catch (_) {
          /* 坏数据直接忽略，按全新会话处理 */
        }
        restoredRef.current = true
      })
      .catch(() => {
        restoredRef.current = true
      })
    return () => {
      cancelled = true
    }
  }, [
    settingsReady,
    restoreSession,
    defaultPlayMode,
    playlistRef,
    currentIndexRef,
    playContextRef,
    restoreSeekRef,
    restoredRef,
    shuffleBagRef,
    setPlaylist,
    setCurrentIndex,
    setVolume,
    setMuted,
    setPlayMode,
    setPlaybackRate,
    setCurrentTime,
  ])

  // ---------- 自动保存 ----------
  // 离散状态（队列/索引/模式/音量等）变化时立即保存；进度按 15s 节流。
  // 队列/索引这两项必须 force：指纹只拿 id 做摘要，拖动排序这类"同集合不同顺序"
  // 的变化不该指望它判出来，引用一变就直接写。
  useEffect(() => {
    persistPlayback(undefined, true)
  }, [persistPlayback, playlist, currentIndex])
  useEffect(() => {
    if (!isPlaying) return
    const id = setInterval(() => persistPlayback(), 15000)
    return () => clearInterval(id)
  }, [persistPlayback, isPlaying])

  // 暂停状态下拖动进度条也要落盘：15s 定时器只在播放中跑，seek 后退出会丢断点。
  // audio 元素由 <audio key={audioEpoch}> 重建；EQ 切换后必须重新挂 seeked，否则监听器会留在已卸载的旧元素上，关应用后断点回到旧位置。
  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    let timer = 0
    const onSeeked = () => {
      clearTimeout(timer)
      timer = setTimeout(() => persistPlayback(undefined, true), 400)
    }
    a.addEventListener('seeked', onSeeked)
    return () => {
      clearTimeout(timer)
      a.removeEventListener('seeked', onSeeked)
    }
  }, [audioRef, persistPlayback, audioEpoch])

  // 音量/静音/模式/倍速变化后防抖写盘；歌词偏移已改为独立设置项，不再进播放快照。
  useEffect(() => {
    const timer = setTimeout(() => persistPlayback(undefined, true), 300)
    return () => clearTimeout(timer)
  }, [persistPlayback, volume, muted, playMode, playbackRate])

  // 暂停/继续也立即写（暂停瞬间的进度比 15s 节流更准）
  useEffect(() => {
    persistPlayback(undefined, true)
  }, [persistPlayback, isPlaying])

  // ---------- 切后台 / 关窗兜底 ----------
  useEffect(() => {
    // 退出/切后台必须强制写：脏检查按 10 秒粒度比进度，正常关窗时最后几秒的断点不能被跳过
    const flush = () => flushNow()
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [flushNow])

  return { persistPlayback, flushNow }
}
