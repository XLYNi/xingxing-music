/*
 * 播放请求入口：把「点第几首、重试失败曲、实时切音质、入队并播放、
 * 播放全部/随机全部、从来源列表起播」从播放状态机中分离出来。
 *
 * 这里只负责解释用户意图与维护播放上下文/洗牌袋；真正的解析、装载、
 * 成功提交与失败回滚仍由 usePlaybackKernel 的 play 状态机完成。
 */
import { useCallback } from 'react'
import { baseKey, queueSignature } from '../lib/trackUtils.js'
import { uniqueTracks, appendUniqueTracks } from '../lib/queueOps.js'
import { ensureShuffleBag } from '../lib/shuffleBag.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/settings').ToastMessage} ToastMessage */
/** @typedef {Record<string, string>} AudioQuality */
/** @typedef {{ autoplay?: boolean, preserveProgress?: boolean, audioQuality?: AudioQuality, startAt?: number }} PlayOptions */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/** @typedef {{ ctxId?: string, random?: boolean, bagKey?: string, replaceQueue?: boolean }} PlayContextOptions */
/** @typedef {{ list: Track[], id?: string, ctxId?: string, bagKey?: string, random?: boolean }} PlayContext */
/** @typedef {{ key: string, signature: string, order: number[], pos: number, history: number[] }} ShuffleBag */
/**
 * @typedef {{
 *   play: (track: Track, index: number, options?: PlayOptions) => Promise<boolean | undefined>,
 *   setToast: (toast: ToastMessage) => void,
 *   audioRef: import('react').RefObject<HTMLAudioElement | null>,
 *   currentIndexRef: import('react').MutableRefObject<number>,
 *   failedTrackRef: import('react').MutableRefObject<FailedTrack | null>,
 *   playlistRef: import('react').MutableRefObject<Track[]>,
 *   playContextRef: import('react').MutableRefObject<PlayContext>,
 *   shuffleBagRef: ShuffleBag,
 *   resetShuffleBag: () => void,
 *   setPlaylist: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setPlayMode: import('react').Dispatch<import('react').SetStateAction<string>>,
 * }} PlaybackRequestsArgs
 */

/** @param {PlaybackRequestsArgs} args */
export default function usePlaybackRequests({
  play,
  setToast,
  audioRef,
  currentIndexRef,
  failedTrackRef,
  playlistRef,
  playContextRef,
  // 注意：这是洗牌袋对象本身（App 传 shuffleBagRef.current），不是 React ref。
  shuffleBagRef,
  resetShuffleBag,
  setPlaylist,
  setPlayMode,
}) {
  /** @type {(i: number) => void} */
  const playAt = useCallback(
    (i) => {
      const t = playlistRef.current[i]
      if (t) void play(t, i)
    },
    [play, playlistRef],
  )

  // 播放失败后的重试：复用失败时的曲目、索引与位置，重新走完整解析链路。
  const retryPlay = useCallback(() => {
    const f = failedTrackRef.current
    if (!f?.track) {
      setToast({ text: '当前没有可重试的播放' })
      return
    }
    const at = f.time
    void play(
      f.track,
      f.index,
      typeof at === 'number' && Number.isFinite(at) && at > 0 ? { startAt: at } : undefined,
    )
  }, [play, failedTrackRef, setToast])

  // 实时切音质：当前曲目按新档位重新解析、重新取流，但保留进度和播放/暂停态。
  // 只在当前音源与调用方匹配时由 App 触发；不改变队列，也不把"下一首"作为生效边界。
  /** @type {(nextQuality: AudioQuality) => Promise<boolean>} */
  const reloadCurrent = useCallback(
    async (nextQuality) => {
      const index = currentIndexRef.current
      const track = playlistRef.current[index]
      const audio = audioRef.current
      if (!track || !audio) return false
      const at = Number.isFinite(audio.currentTime) ? audio.currentTime : 0
      const autoplay = !audio.paused
      const started = await play(track, index, {
        startAt: at,
        autoplay,
        preserveProgress: true,
        audioQuality: nextQuality,
      })
      // 只有 play 明确返回 true 才算起播成功；undefined/false 都要提示失败。
      return started === true
    },
    [audioRef, currentIndexRef, play, playlistRef],
  )

  /** @type {(tracks: Track[]) => void} */
  const addAndPlay = useCallback(
    (tracks) => {
      // 先对输入自身去重；已在队列的歌不重复追加，但仍要能定位并播放它。
      const wanted = uniqueTracks(tracks)
      if (!wanted.length) return
      const result = appendUniqueTracks(playlistRef.current, wanted)
      if (result.fresh.length) {
        setPlaylist(result.list)
        resetShuffleBag()
      }
      // 语义是"播用户请求的第一首"，不是"播第一个新增项"。
      const requestedKey = baseKey(wanted[0].key)
      const idx = playlistRef.current.findIndex((/** @type {Track} */ t) => baseKey(t.key) === requestedKey)
      if (idx >= 0) playAt(idx)
    },
    [playAt, playlistRef, resetShuffleBag, setPlaylist],
  )

  // 播放全部 / 随机播放全部——整列表入列并从第一首开始，同时设为播放上下文。
  /** @type {(tracks: Track[], random?: boolean) => void} */
  const playAll = useCallback(
    (tracks, random) => {
      // 页面列表可能混入 null；同时按 baseKey 去掉列表自身的重复项。
      const seen = new Set()
      /** @type {Track[]} */
      const list = (Array.isArray(tracks) ? tracks : []).filter((t) => {
        if (!t || !t.key) return false
        const k = baseKey(t.key)
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
      if (!list.length) return
      // 随机只认全局播放模式一个真相源。此前 ctx.random 另存一份，用户点掉控制栏随机按钮后 ctx.random 仍为 true，导致"按钮关了还在随机"。
      // 非随机“播放全部”必须把全局模式从 shuffle 改回 order，否则用户从随机状态点“播放全部”，后续仍然随机切歌。
      setPlayMode(random ? 'shuffle' : 'order')
      resetShuffleBag()
      // 「播放全部」语义是替换队列从第一首播，不是把上一列表的歌留在队列里。
      setPlaylist([...list])
      // ctx.random 留给"猜你想听"等带 bagKey 的不放回洗牌列表专用，这里必须置 false
      playContextRef.current = { list, ctxId: '', id: list[0]?.source || '', random: false, bagKey: '' }
      // 随机播放全部时首曲也随机，而不是永远从列表第一首开始。
      // 后续切曲由全局 shuffle 模式接管（nextTrack 读 shuffle），与这里口径一致。
      const startIdx = random && list.length > 1 ? Math.floor(Math.random() * list.length) : 0
      void play(list[startIdx], startIdx)
    },
    [play, playContextRef, resetShuffleBag, setPlayMode, setPlaylist],
  )
  /** @type {(tracks: Track[]) => void} */
  const shuffleAll = useCallback((tracks) => playAll(tracks, true), [playAll])

  // 从任意列表的某首歌开始播放：登记该列表为播放上下文，然后把歌入列并播放。
  // ctxList 为该列表的全部曲目（已转成 track），index 为点击的那首。
  /** @type {(ctxList: Track[], index: number, options?: PlayContextOptions) => void} */
  const playFromList = useCallback(
    (ctxList, index, options) => {
      if (!Array.isArray(ctxList) || !ctxList.length || index < 0 || index >= ctxList.length) return
      const clicked = ctxList[index]
      if (!clicked || !clicked.key) return
      // 列表可能有重复/空 key。上下文和队列必须使用同一份按 key 去重后的列表，否则重复 key 会让队列 index 与上下文 index 分叉，切歌时找不到/切错。
      /** @type {Track[]} */
      const list = []
      const seen = new Set()
      for (const t of ctxList) {
        if (!t || !t.key) continue
        const k = baseKey(t.key)
        if (seen.has(k)) continue
        seen.add(k)
        list.push(t)
      }
      const trackKey = baseKey(clicked.key)
      const targetIndex = list.findIndex((t) => baseKey(t.key) === trackKey)
      if (targetIndex < 0) return
      const track = list[targetIndex]
      playContextRef.current = {
        list,
        ctxId: options?.ctxId || '',
        id: list[0]?.source || '',
        random: !!options?.random,
        bagKey: options?.bagKey || '',
      }
      /** @param {number} queueLength @param {number} atIndex @param {Track[]} [queue] */
      const primeShuffleBag = (queueLength, atIndex, queue) => {
        // 洗牌袋定位：让随机序列的游标始终跟随「本次真正要播的这首歌」。
        // 队列没变时只移动游标；重建/重置队列后才按最终实际队列重新洗牌。
        if (!options?.random || !options?.bagKey) return
        ensureShuffleBag(shuffleBagRef, {
          key: options.bagKey,
          signature: queueSignature(queue || list),
          length: queueLength,
          atIndex,
          seek: true,
        })
      }
      // 用户主动点歌：把「从哪点的那个列表」整体设为播放队列，从点击的那首开始播，这样播放队列页显示的就是该列表全部歌曲，而不是只有点的那一首。
      if (options?.replaceQueue) {
        resetShuffleBag()
        setPlaylist(list)
        primeShuffleBag(list.length, targetIndex, list)
        void play(track, targetIndex)
        return
      }
      // 非替换入口保留旧行为：已存在则跳过，否则追加到队尾。
      const existing = new Set(playlistRef.current.map((/** @type {Track} */ t) => baseKey(t.key)))
      if (existing.has(trackKey)) {
        const idx = playlistRef.current.findIndex((/** @type {Track} */ t) => baseKey(t.key) === trackKey)
        if (idx >= 0) playAt(idx)
      } else {
        resetShuffleBag()
        const next = [...playlistRef.current, track]
        setPlaylist(next)
        primeShuffleBag(next.length, next.length - 1, next)
        void play(track, next.length - 1)
      }
    },
    [play, playAt, playContextRef, playlistRef, resetShuffleBag, setPlaylist, shuffleBagRef],
  )

  return {
    playAt,
    retryPlay,
    reloadCurrent,
    addAndPlay,
    playAll,
    shuffleAll,
    playFromList,
  }
}
