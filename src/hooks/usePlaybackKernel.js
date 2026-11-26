/* 播放内核：状态机、切歌、队列增删、播放全部、模式联动。
   拆分第 8 步，从 App.jsx 整块镜像搬迁——函数体一字未改，
   依赖全部通过参数显式注入（ref 与 setter 都从 App 传进来），不靠闭包偷变量。 */
import { useCallback, useRef } from 'react'
import { baseKey, shuffledIndices } from '../lib/trackUtils.js'
import { resolveUrl } from '../lib/resolveUrl.js'

export default function usePlaybackKernel({
  audioRef, playTokenRef, failedTrackRef, restoreSeekRef,
  playlistRef, currentIndexRef, logicalIndexRef, bufferingRef,
  playContextRef, contextListsRef, shuffleBagRef,
  audioGraphRef, teardownEqRef, dragIndexRef, dragListIdRef, dragTrackRef,
  shuffle, playMode,
  setPlaylist, setCurrentIndex, setIsPlaying, setIsBuffering, setCurrentTime,
  setDuration, setPlayErr, setHistory, setPlayMode, setQueueSelected, setQueueSelectMode,
  moveTrackInPlaylist,
}) {
  // 谁把"缓冲中"点亮了：令牌作废时要由点亮者自己收回，否则删当前曲/清队列后
  // 会停在"取流中…"永不消失（新起播已接管时不能误收，所以用令牌判定归属）
  const bufferingTokenRef = useRef(0)
  // G-01/H-01/M-05：单向播放状态机。
  // 语义：先解析地址 → 元数据立即提交（标题/进度归零，给用户即时反馈）→ 等 audio 真正
  // 可播（canplay）→ 才标记播放中、写历史。解析/起播失败则完整回滚（音源、索引、播放态），
  // 杜绝"标题切了声音没切""加载中点下一首被吞/重播当前""失败曲污染最近播放"。
  // 令牌 token 在每次点歌时递增，任何过期异步结果一律作废，互不串台。
  const play = useCallback(async (track, index, options) => {
    if (!track) return
    // N-P1-01：EQ 曾接管元素时，若本次要播在线源（跨域会被 Web Audio 静音），
    // 先彻底拆线并重建干净元素。teardownEqRef 在下方定义，用 ref 转发避免 TDZ。
    if (track.source !== 'local' && audioGraphRef.current) teardownEqRef.current?.(false)
    const token = ++playTokenRef.current   // P0-02：每次点歌让旧请求令牌过期
    setPlayErr('')
    failedTrackRef.current = null
    const audio = audioRef.current
    if (!audio) return
    const valid = () => token === playTokenRef.current
    // 令牌已失效时，把"本次点亮的缓冲态"收回去；不属于本次的（已被新起播接管）不动
    const releaseBuffering = () => {
      if (bufferingTokenRef.current === token && bufferingRef.current) {
        bufferingRef.current = false
        setIsBuffering(false)
        bufferingTokenRef.current = 0
      }
    }
    const stale = () => {
      if (valid()) return false
      releaseBuffering()
      return true
    }

    // 切歌前快照：失败时据此回滚，声音与标题始终一致
    const prevIndex = currentIndexRef.current
    const prevSrc = audio.src
    const prevTime = audio.currentTime

    // 意图先行：标题/索引立刻指向目标曲目，进度归零；缓冲期屏蔽旧曲残留的进度回填
    setCurrentIndex(index)
    currentIndexRef.current = index
    logicalIndexRef.current = index
    setCurrentTime(0)
    setDuration(0)
    setIsBuffering(true)
    bufferingRef.current = true
    bufferingTokenRef.current = token

    let seekClip = null
    let cached = null                       // P1-06：重试复用首次解析结果，避免本地文件重复 IO
    let lastErr = null
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          if (!cached) cached = await resolveUrl(track)
          if (stale()) return
          audio.src = cached.url
          if (cached.clipStartMs) {
            // 汽水试听段：等元数据就绪后跳到片段起点（副歌），而非 0 秒前奏
            seekClip = () => {
              audio.removeEventListener('loadedmetadata', seekClip)
              if (!valid()) return
              try {
                const max = Number.isFinite(audio.duration) ? Math.max(0, audio.duration - 0.1) : cached.clipStartMs / 1000
                audio.currentTime = Math.min(cached.clipStartMs / 1000, max)
              } catch (_) {}
            }
            audio.addEventListener('loadedmetadata', seekClip)
          }
          // H-01：等"可播"信号而非只等 play() 被调用——加载期间收到新切歌指令时，
          // 令牌变化会让本次结果作废，不会把旧曲从头重播当成"切歌成功"。
          await new Promise((resolve, reject) => {
            if (!valid()) return reject(new Error('已取消'))
            let done = false
            const cleanup = () => {
              if (done) return
              done = true
              clearTimeout(timer)
              audio.removeEventListener('canplay', onReady)
              audio.removeEventListener('error', onError)
            }
            const onReady = () => { cleanup(); resolve() }
            const onError = () => { cleanup(); reject(new Error('音频解码失败')) }
            const timer = setTimeout(() => { cleanup(); reject(new Error('播放启动超时')) }, 10000)
            audio.addEventListener('canplay', onReady)
            audio.addEventListener('error', onError)
            audio.play().catch(() => { /* 起播失败由 canplay/error/超时统一处理 */ })
          })
          if (stale()) return
          // 真正可播：解除缓冲、写历史（M-05：只在确认能播后写入）
          if (seekClip) audio.removeEventListener('loadedmetadata', seekClip)
          // 续播：解析成功后跳到保存的断点。放在 canplay 之后，元素已可 seek。
          const startAt = Number(options?.startAt) || 0
          if (startAt > 0) {
            try { audio.currentTime = Math.min(startAt, Number.isFinite(audio.duration) ? audio.duration : startAt) } catch (_) {}
            setCurrentTime(startAt)
          }
          bufferingRef.current = false
          setIsBuffering(false)
          setIsPlaying(true)
          // N16-20：断点已被消费（本次起播带 startAt，或普通切歌已归零），清掉旧值，
          // 避免之后清空队列/删除当前曲再点播放时把上一首的断点套到新曲上。
          restoreSeekRef.current = 0
          setHistory((h) => [track, ...h.filter((t) => baseKey(t.key) !== baseKey(track.key))].slice(0, 100))
          return
        } catch (e) {
          if (!valid()) return
          lastErr = e
          if (attempt === 0) {
            audio.pause()
            await new Promise((r) => setTimeout(r, 300))
          }
        }
      }
    } finally {
      // 令牌可能已被新一次切歌作废，但监听函数是本次闭包自己的引用，一律摘掉都不误伤
      if (seekClip) audio.removeEventListener('loadedmetadata', seekClip)
    }
    if (stale()) return
    // 彻底失败：完整回滚到切歌前——音源、进度、索引、缓冲态、播放态
    bufferingRef.current = false
    setIsBuffering(false)
    if (prevSrc) {
      try {
        audio.src = prevSrc
        if (Number.isFinite(prevTime) && prevTime > 0) {
          // 回滚监听也要认令牌：若期间用户已点了别的歌，不能把旧进度套到新曲上
          const restore = () => { audio.removeEventListener('loadedmetadata', restore); if (!valid()) return; try { audio.currentTime = prevTime } catch (_) {} }
          if (audio.readyState >= 1) restore()
          else audio.addEventListener('loadedmetadata', restore)
        }
      } catch (_) {}
    }
    setCurrentIndex(prevIndex)
    currentIndexRef.current = prevIndex
    logicalIndexRef.current = prevIndex
    setIsPlaying(false)
    failedTrackRef.current = { track, index }
    setPlayErr('播放失败：' + (lastErr?.message || lastErr || '音频加载失败'))
  }, [audioGraphRef, audioRef, bufferingRef, currentIndexRef, failedTrackRef, logicalIndexRef, playTokenRef, restoreSeekRef, setCurrentIndex, setCurrentTime, setDuration, setHistory, setIsBuffering, setIsPlaying, setPlayErr, teardownEqRef])

  const playAt = useCallback((i) => {
    const t = playlistRef.current[i]
    if (t) play(t, i)
  }, [play, playlistRef])

  // 播放失败后的重试：复用失败时的曲目与索引，重新走完整解析链路。
  const retryPlay = useCallback(() => {
    const f = failedTrackRef.current
    if (f) play(f.track, f.index)
  }, [play, failedTrackRef])

  // 删掉"正在播放的那一首"的统一收尾：作废令牌、收回缓冲、停音源、索引归 -1、进度归零。
  // 单曲删 / 批量删 / 本地库删三个入口共用这一份——原先各写一遍，已经漂移出
  // "删当前曲后取流中永不消失"这种 bug（有的清了 isBuffering，有的没清）。
  const resetCurrentAfterRemoval = useCallback(() => {
    ++playTokenRef.current
    bufferingRef.current = false
    bufferingTokenRef.current = 0
    setIsBuffering(false)
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = '' }
    currentIndexRef.current = -1
    logicalIndexRef.current = -1
    setCurrentIndex(-1)
    setIsPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    restoreSeekRef.current = 0  // N16-20：删当前曲时一并清断点，防止残留断点套到下一首
  }, [audioRef, bufferingRef, currentIndexRef, logicalIndexRef, playTokenRef, restoreSeekRef, setCurrentIndex, setCurrentTime, setDuration, setIsBuffering, setIsPlaying])

  // 删除队列项时同步播放上下文：队列与上下文可能已经分叉（enqueue/playNext 只动队列，
  // 上下文仍是原来的列表），所以不能拿队列下标直接删上下文——按歌曲 key 找同一首再删。
  const dropCtxTrack = useCallback((track) => {
    const ctx = playContextRef.current
    if (!ctx?.list?.length || !track?.key) return
    const k = baseKey(track.key)
    const at = ctx.list.findIndex((t) => baseKey(t.key) === k)
    if (at < 0) return
    playContextRef.current = { ...ctx, list: [...ctx.list.slice(0, at), ...ctx.list.slice(at + 1)] }
  }, [playContextRef])

  // U2：从队列移除指定曲目；正在播放的那首被移除时暂停并归零
  const removeFromQueue = useCallback((i) => {
    const removed = playlistRef.current[i]
    const next = playlistRef.current.filter((_, idx) => idx !== i)
    playlistRef.current = next
    setPlaylist(next)
    // N-P2-09：同步播放上下文队列，删歌后 next/prev 不再按旧快照切到已删曲目
    dropCtxTrack(removed)
    if (i === currentIndexRef.current) {
      resetCurrentAfterRemoval()
    } else if (i < currentIndexRef.current) {
      const ci = currentIndexRef.current - 1
      currentIndexRef.current = ci
      logicalIndexRef.current = ci
      setCurrentIndex(ci)
    }
  }, [resetCurrentAfterRemoval, dropCtxTrack, playlistRef, setPlaylist, currentIndexRef, logicalIndexRef, setCurrentIndex])

  // M-06：清空队列必须连播放上下文、索引、audio.src 一起清，否则空态按播放还能续播旧歌
  const clearQueue = useCallback(() => {
    ++playTokenRef.current
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = '' }
    playlistRef.current = []
    setPlaylist([])
    playContextRef.current = { list: [], ctxId: '', id: '', random: false, bagKey: '' }
    currentIndexRef.current = -1
    logicalIndexRef.current = -1
    setCurrentIndex(-1)
    setIsPlaying(false)
    setIsBuffering(false)
    bufferingRef.current = false
    setCurrentTime(0)
    setDuration(0)
    restoreSeekRef.current = 0  // N16-20：清空队列时一并清断点
  }, [audioRef, bufferingRef, currentIndexRef, logicalIndexRef, playContextRef, playTokenRef, playlistRef, restoreSeekRef, setCurrentIndex, setCurrentTime, setDuration, setIsBuffering, setIsPlaying, setPlaylist])

  // 队列批量删除：删除选中的索引，修正当前播放索引
  const removeSelectedFromQueue = useCallback((indices) => {
    const del = new Set(indices)
    if (!del.size) return
    const removedBefore = indices.filter((i) => i < currentIndexRef.current).length
    const removedTracks = indices.map((i) => playlistRef.current[i]).filter(Boolean)
    const next = playlistRef.current.filter((_, i) => !del.has(i))
    playlistRef.current = next
    setPlaylist(next)
    // 批量删同样按 key 同步上下文：队列下标与上下文下标一旦分叉就会删错
    removedTracks.forEach(dropCtxTrack)
    if (del.has(currentIndexRef.current)) {
      resetCurrentAfterRemoval()
    } else {
      const ci = currentIndexRef.current - removedBefore
      currentIndexRef.current = ci; logicalIndexRef.current = ci
      setCurrentIndex(ci)
    }
    setQueueSelected(new Set())
    setQueueSelectMode(false)
  }, [resetCurrentAfterRemoval, dropCtxTrack, playlistRef, setPlaylist, currentIndexRef, logicalIndexRef, setCurrentIndex, setQueueSelected, setQueueSelectMode])

  // 队列拖拽排序：移动曲目并同步当前播放索引、上下文列表
  const moveTrackInQueue = useCallback((from, to) => {
    if (from === to || from < 0 || to < 0) return
    const list = [...playlistRef.current]
    if (from >= list.length || to >= list.length) return
    const [item] = list.splice(from, 1)
    list.splice(to, 0, item)
    playlistRef.current = list
    setPlaylist(list)
    const ctx = playContextRef.current
    if (ctx?.list?.length === list.length) playContextRef.current = { ...ctx, list }
    const cur = currentIndexRef.current
    let ci = cur
    if (cur === from) ci = to
    else if (from < cur && to >= cur) ci = cur - 1
    else if (from > cur && to <= cur) ci = cur + 1
    if (ci !== cur) { currentIndexRef.current = ci; logicalIndexRef.current = ci; setCurrentIndex(ci) }
  }, [currentIndexRef, logicalIndexRef, playContextRef, playlistRef, setCurrentIndex, setPlaylist])

  // N16-23：稳定的拖拽/批量选择回调，供 TrackRow memo 比较器按引用判断，避免每次 App 重渲染都重建
  // 跨列表拖拽（批 6）：dragstart 同时记下曲目本体与来源列表，拖到别处才知道"拖来的是谁、从哪来"
  const onDragStartStable = useCallback((_e, idx, track, listId) => {
    dragIndexRef.current = idx
    dragTrackRef.current = track || null
    if (listId) dragListIdRef.current = listId
  }, [dragIndexRef, dragListIdRef, dragTrackRef])
  const onDragEndStable = useCallback(() => {
    dragIndexRef.current = null
    dragTrackRef.current = null
  }, [dragIndexRef, dragTrackRef])
  // onDropQueue 见下方 enqueueTracks 之后（跨列表入队要用到它）
  const onDropPlaylist = useCallback((_e, idx) => {
    const from = dragIndexRef.current
    const listId = dragListIdRef.current
    dragIndexRef.current = null
    if (from !== null && listId) moveTrackInPlaylist(listId, from, idx)
  }, [moveTrackInPlaylist, dragIndexRef, dragListIdRef])
  const toggleQueueSelect = useCallback((idx) => setQueueSelected((prev) => {
    const next = new Set(prev)
    if (next.has(idx)) next.delete(idx); else next.add(idx)
    return next
  }), [setQueueSelected])
  // N16-13：单行删除加二次确认，降低误触成本（批量删除走独立入口，不受影响）
  const confirmRemoveFromQueue = useCallback((idx) => {
    const t = playlistRef.current[idx]
    if (t && window.confirm(`从队列移除「${t.title}」？`)) removeFromQueue(idx)
  }, [removeFromQueue, playlistRef])

  // M-01：纯入队——去重追加到队尾，绝不切歌。右键「加入队尾」用它，与文案一致。
  const enqueueTracks = useCallback((tracks) => {
    const existing = new Set(playlistRef.current.map((t) => baseKey(t.key)))
    const fresh = tracks.filter((t) => !existing.has(baseKey(t.key)))
    if (!fresh.length) return 0
    const next = [...playlistRef.current, ...fresh]
    playlistRef.current = next
    setPlaylist(next)
    return fresh.length
  }, [playlistRef, setPlaylist])

  // 批 6：跨列表拖拽。队列页行落点有两种语义——
  // 同队列内拖动 = 排序；从别的列表拖来 = 插到该行位置（纯入队、不切歌）。
  // 两者都必须带着"当前播放索引"一起走，否则拖完当前曲会莫名跳到别首。
  const onDropQueue = useCallback((_e, idx) => {
    const from = dragIndexRef.current
    const srcList = dragListIdRef.current
    const tr = dragTrackRef.current
    dragIndexRef.current = null
    dragTrackRef.current = null
    if (srcList && srcList !== 'queue' && tr) {
      const list = [...playlistRef.current]
      const existing = new Set(list.map((t) => baseKey(t.key)))
      if (existing.has(baseKey(tr.key))) return   // 已在队列：不重复加，也不打断排序
      const at = Math.max(0, Math.min(idx ?? list.length, list.length))
      list.splice(at, 0, tr)
      playlistRef.current = list
      setPlaylist(list)
      const ctx = playContextRef.current
      if (ctx?.list?.length === list.length - 1) playContextRef.current = { ...ctx, list }
      const cur = currentIndexRef.current
      if (cur != null && at <= cur) {
        const ci = cur + 1
        currentIndexRef.current = ci
        logicalIndexRef.current = ci
        setCurrentIndex(ci)
      }
      return
    }
    if (from !== null) moveTrackInQueue(from, idx)
  }, [moveTrackInQueue, dragIndexRef, dragListIdRef, dragTrackRef, playlistRef, setPlaylist, playContextRef, currentIndexRef, logicalIndexRef, setCurrentIndex])

  // 侧栏「播放队列」落点：纯入队到队尾，绝不切歌（与右键「加入队尾」同口径）
  const dropOnQueue = useCallback(() => {
    const tr = dragTrackRef.current
    const srcList = dragListIdRef.current
    dragTrackRef.current = null
    dragIndexRef.current = null
    if (!tr || srcList === 'queue') return 0
    return enqueueTracks([tr])
  }, [enqueueTracks, dragTrackRef, dragIndexRef, dragListIdRef])

  const addAndPlay = useCallback((tracks) => {
    // 同一首歌（相同 key）在队列里只保留一份；用 baseKey 比较，避免列表前缀造成同曲双份
    const existing = new Set(playlistRef.current.map((t) => baseKey(t.key)))
    const fresh = tracks.filter((t) => !existing.has(baseKey(t.key)))
    if (!fresh.length) {
      // 全部已存在：直接跳到第一首已存在的曲目，不重复追加
      if (tracks.length) {
        const idx = playlistRef.current.findIndex((t) => baseKey(t.key) === baseKey(tracks[0].key))
        if (idx >= 0) playAt(idx)
      }
      return
    }
    const start = playlistRef.current.length
    const next = [...playlistRef.current, ...fresh]
    playlistRef.current = next
    setPlaylist(next)
    play(next[start], start)
  }, [play, playAt, playlistRef, setPlaylist])

  // U11：播放全部 / 随机播放全部——整列表入列并从第一首开始，同时设为播放上下文。
  // 注意：依赖数组 [addAndPlay] 在渲染时立即读取该变量，因此必须定义在 addAndPlay 之后，
  // 否则会触发 JS 暂时性死区（Cannot access before initialization）导致整个 App 白屏。
  const playAll = useCallback((tracks, random) => {
    if (!tracks?.length) return
    // N-P1-04：随机只认全局播放模式一个真相源。此前 ctx.random 另存一份，
    // 用户点掉控制栏随机按钮后 ctx.random 仍为 true，导致"按钮关了还在随机"。
    if (random) setPlayMode('shuffle')
    // M-15：「播放全部」语义是替换队列从第一首播，不是把上一列表的歌留在队列里。
    playlistRef.current = [...tracks]
    setPlaylist(playlistRef.current)
    // ctx.random 留给"猜你想听"等带 bagKey 的不放回洗牌列表专用，这里必须置 false
    playContextRef.current = { list: tracks, ctxId: '', id: tracks[0]?.source || '', random: false, bagKey: '' }
    // N16-21：随机播放全部时首曲也随机，而不是永远从列表第一首开始。
    // 后续切曲由全局 shuffle 模式接管（nextTrack 读 shuffle），与这里口径一致。
    const startIdx = random && tracks.length > 1 ? Math.floor(Math.random() * tracks.length) : 0
    play(tracks[startIdx], startIdx)
  }, [play, playContextRef, playlistRef, setPlayMode, setPlaylist])
  const shuffleAll = useCallback((tracks) => playAll(tracks, true), [playAll])

  // 从任意列表的某首歌开始播放：登记该列表为播放上下文，然后把歌入列并播放。
  // ctxList 为该列表的全部曲目（已转成 track），index 为点击的那首。
  const playFromList = useCallback((ctxList, index, options) => {
    if (!ctxList || !ctxList.length || index < 0 || index >= ctxList.length) return
    playContextRef.current = { list: ctxList, ctxId: options?.ctxId || '', id: ctxList[0]?.source || '', random: !!options?.random, bagKey: options?.bagKey || '' }
    // 洗牌袋定位：让随机序列的游标始终跟随「本次真正要播的这首歌」。
    // 这样卡片点播 / 控制栏切歌 / 播完自动切共用一套袋子，显示与播放永远一致。
    if (options?.random && options?.bagKey) {
      if (shuffleBagRef.key !== options.bagKey || shuffleBagRef.order.length !== ctxList.length) {
        shuffleBagRef.key = options.bagKey
        shuffleBagRef.order = shuffledIndices(ctxList.length)
      }
      const at = shuffleBagRef.order.indexOf(index)
      if (at >= 0) shuffleBagRef.pos = at
    }
    const track = ctxList[index]
    // 用户主动点歌：把「从哪点的那个列表」整体设为播放队列，从点击的那首开始播，
    // 这样播放队列页显示的就是该列表全部歌曲，而不是只有点的那一首。
    // 注意：仅点歌（replaceQueue）走替换；next/prev 切歌仍走下面的去重追加，避免切歌时反复重建队列。
    if (options?.replaceQueue) {
      const next = [...ctxList]
      playlistRef.current = next
      setPlaylist(next)
      play(track, index)
      return
    }
    // 切歌（next/prev）：复用去重入列，若已在队列跳过去播，否则追加到队尾
    const existing = new Set(playlistRef.current.map((t) => baseKey(t.key)))
    if (existing.has(baseKey(track.key))) {
      const idx = playlistRef.current.findIndex((t) => baseKey(t.key) === baseKey(track.key))
      if (idx >= 0) playAt(idx)
    } else {
      const next = [...playlistRef.current, track]
      playlistRef.current = next
      setPlaylist(next)
      play(track, next.length - 1)
    }
  }, [play, playAt, playContextRef, playlistRef, setPlaylist, shuffleBagRef])

  const nextTrack = useCallback((options) => {
    const ctx = playContextRef.current
    // P1-07：优先用页面最新登记的列表，收藏刷新/重登后不会仍在旧数组里切
    const list = (ctx.ctxId && contextListsRef.current[ctx.ctxId]?.length)
      ? contextListsRef.current[ctx.ctxId]
      : (ctx.list.length ? ctx.list : playlistRef.current)
    if (!list.length) return
    const curKey = playlistRef.current[currentIndexRef.current]?.key
    const pos = list.findIndex((t) => baseKey(t.key) === baseKey(curKey))
    // 顺序模式（播完即停）：自然播到列表最后一首时停止，不循环回第一首。
    // 手动点"下一曲"不受此限——用户主动操作仍可循环。
    // pos === -1：当前曲不在上下文列表里（重登后 key 变了、列表被刷新替换），
    // 此时也不该绕回第一首继续唱，按"播完即停"处理。
    if (options?.natural && playMode === 'order' && (pos === -1 || pos === list.length - 1)) {
      const audio = audioRef.current
      if (audio) { audio.pause(); try { audio.currentTime = 0 } catch (_) {} }
      setIsPlaying(false)
      return
    }
    let nextPos
    if (ctx.random && list.length > 1) {
      // 猜你想听：不放回洗牌。把整个池子打乱成序列依次播，一轮内每首只出现一次，播完重洗。
      if (shuffleBagRef.key !== ctx.bagKey || shuffleBagRef.order.length !== list.length) {
        shuffleBagRef.key = ctx.bagKey
        shuffleBagRef.order = shuffledIndices(list.length)
        shuffleBagRef.pos = pos >= 0 ? shuffleBagRef.order.indexOf(pos) : -1
      }
      let p = shuffleBagRef.pos + 1
      if (p >= list.length) {
        shuffleBagRef.order = shuffledIndices(list.length)
        p = 0
      }
      shuffleBagRef.pos = p
      nextPos = shuffleBagRef.order[p]
    } else if (shuffle && list.length > 1) {
      do { nextPos = Math.floor(Math.random() * list.length) } while (nextPos === pos)
    } else {
      nextPos = pos < 0 ? 0 : (pos + 1) % list.length
    }
    playFromList(list, nextPos, { random: ctx.random, bagKey: ctx.bagKey, ctxId: ctx.ctxId })
  }, [shuffle, playMode, playFromList, audioRef, contextListsRef, currentIndexRef, playContextRef, playlistRef, setIsPlaying, shuffleBagRef])

  const prevTrack = useCallback(() => {
    if (audioRef.current && audioRef.current.currentTime > 3) { audioRef.current.currentTime = 0; return }
    const ctx = playContextRef.current
    const list = (ctx.ctxId && contextListsRef.current[ctx.ctxId]?.length)
      ? contextListsRef.current[ctx.ctxId]
      : (ctx.list.length ? ctx.list : playlistRef.current)
    if (!list.length) return
    const curKey = playlistRef.current[currentIndexRef.current]?.key
    const pos = list.findIndex((t) => baseKey(t.key) === baseKey(curKey))
    const prevPos = pos <= 0 ? list.length - 1 : pos - 1
    playFromList(list, prevPos, { random: ctx.random, bagKey: ctx.bagKey, ctxId: ctx.ctxId })
  }, [playFromList, audioRef, contextListsRef, currentIndexRef, playContextRef, playlistRef])

  const togglePlay = useCallback(() => {
    const audio = audioRef.current
    if (!audio.src) {
      // 续播：恢复后 audio 尚未解析，从保存的曲目索引与进度起播
      if (playlistRef.current.length) {
        const i = currentIndexRef.current >= 0 ? currentIndexRef.current : 0
        const t = playlistRef.current[i]
        if (t) play(t, i, { startAt: restoreSeekRef.current })
      }
      return
    }
    if (audio.paused) {
      audio.play().then(() => setIsPlaying(true)).catch(() => {
        // 暂停态续播失败（多为签名地址失效）：重新解析并重试当前曲目
        const t = playlistRef.current[currentIndexRef.current]
        if (t) play(t, currentIndexRef.current)
      })
    } else { audio.pause(); setIsPlaying(false) }
  }, [play, audioRef, currentIndexRef, playlistRef, restoreSeekRef, setIsPlaying])


  return {
    play, playAt, retryPlay,
    resetCurrentAfterRemoval,
    removeFromQueue, clearQueue, removeSelectedFromQueue, moveTrackInQueue,
    onDragStartStable, onDragEndStable, onDropQueue, onDropPlaylist, dropOnQueue,
    toggleQueueSelect, confirmRemoveFromQueue,
    enqueueTracks, addAndPlay, playAll, shuffleAll, playFromList,
    nextTrack, prevTrack, togglePlay,
  }
}
