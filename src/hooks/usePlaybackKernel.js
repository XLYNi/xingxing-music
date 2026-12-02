/*
 * 播放内核：播放状态机、切歌、队列增删、播放全部与模式联动。
 *
 * 依赖全部通过参数显式注入（ref 与 setter 由 App 传入），便于测试与复用。
 * 队列与当前索引以 lib/playbackStore.js 为唯一来源。
 */
import { useCallback, useRef } from 'react'
import { baseKey, shuffledIndices } from '../lib/trackUtils.js'
import { canUseWebAudio } from '../lib/mediaCors.js'
import { cancelCrossfade, startCrossfadeGhost } from '../lib/crossfade.js'
import {
  resolveUrl as resolveUrlDefault,
  invalidateResolvedUrl as invalidateResolvedUrlDefault,
  cacheResolvedAudio as cacheResolvedAudioDefault,
  isPreviewClip,
} from '../lib/resolveUrl.js'
import {
  isDefinitiveResolveError,
  isLocalTrack,
  resolveAttemptLimit,
  takePlayToken,
  isPlayTokenCurrent,
} from '../lib/playbackResolve.js'

export default function usePlaybackKernel({
  confirm,
  resolveUrl = resolveUrlDefault,
  invalidateResolvedUrl = invalidateResolvedUrlDefault,
  cacheResolvedAudio = cacheResolvedAudioDefault,
  audioRef,
  playTokenRef,
  failedTrackRef,
  restoreSeekRef,
  playlistRef,
  currentIndexRef,
  bufferingRef,
  playContextRef,
  contextListsRef,
  // 注意：这是洗牌袋对象本身（App 传 shuffleBagRef.current），不是 React ref。
  shuffleBagRef,
  audioGraphRef,
  teardownEqRef,
  dragIndexRef,
  dragListIdRef,
  dragTrackRef,
  shuffle,
  playMode,
  audioQualityRef,
  autoSkipFailedRef,
  fadeInMsRef,
  crossfadeMsRef,
  nextTrackRef,
  setPlaylist,
  setCurrentIndex,
  setIsPlaying,
  setIsBuffering,
  setCurrentTime,
  setDuration,
  setPlayErr,
  setToast,
  setHistory,
  setPlayMode,
  setQueueSelected,
  setQueueSelectMode,
  moveTrackInPlaylist,
}) {
  // 谁把"缓冲中"点亮了：令牌作废时要由点亮者自己收回，否则删当前曲/清队列后
  // 会停在"取流中…"永不消失（新起播已接管时不能误收，所以用令牌判定归属）
  const bufferingTokenRef = useRef(0)
  // 连续自动跳过的上限：整张队列都取流失败时，不能无限“跳下一首”转圈。
  const autoSkipChainRef = useRef(0)
  // 队列发生任何顺序或内容变化后，旧洗牌袋索引失效。统一清空，
  // nextTrack 发现 key 或长度不匹配时会按当前队列重建，避免串用别的列表。
  const resetShuffleBag = useCallback(() => {
    if (!shuffleBagRef) return
    shuffleBagRef.key = ''
    shuffleBagRef.order = []
    shuffleBagRef.pos = -1
    shuffleBagRef.history = []
  }, [shuffleBagRef])
  // 单向播放状态机。
  // 语义：先解析地址 → 元数据立即提交（标题/进度归零，给用户即时反馈）→ 等 audio 真正
  // 可播（canplay）→ 才标记播放中、写历史。解析/起播失败则完整回滚（音源、索引、播放态），杜绝"标题切了声音没切""加载中点下一首被吞/重播当前""失败曲污染最近播放"。
  // 令牌 token 在每次点歌时递增，任何过期异步结果一律作废，互不串台。
  const play = useCallback(
    async (track, index, options) => {
      if (!track) return
      const autoplay = options?.autoplay !== false
      const preserveProgress = options?.preserveProgress === true
      const requestedQuality = options?.audioQuality || audioQualityRef.current
      const startAt = Number(options?.startAt) || 0
      let audio = audioRef.current
      if (!audio) return
      // 切歌前快照必须在 teardownEq 之前取：拆线会清掉 audio.src，之后解析失败时就没有可回滚的上一首了。
      const prevIndex = currentIndexRef.current
      const prevSrc = audio.src
      const prevTime = audio.currentTime
      const prevDuration = Number.isFinite(audio.duration) ? audio.duration : 0
      const prevPaused = audio.paused
      const token = takePlayToken(playTokenRef) // 每次点歌让旧请求令牌过期
      setPlayErr('')
      failedTrackRef.current = null
      const valid = () => isPlayTokenCurrent(playTokenRef, token)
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

      // 切歌时做交叉淡化：手动下一首和自然播完前的自动切歌都适用；
      // 同一首重载、断点续播、均衡器接管时跳过。
      // 影子音频只延续旧曲的尾音，不参与 currentIndex / 播放态 / 媒体会话。
      const crossfadeMs = Number(crossfadeMsRef?.current) || 0
      const outgoingTrack = playlistRef.current?.[prevIndex]
      const sameTrack = outgoingTrack && track?.key && baseKey(outgoingTrack.key) === baseKey(track.key)
      let crossfadeGhost = null
      cancelCrossfade(audio)
      if (
        crossfadeMs > 0 &&
        autoplay &&
        !preserveProgress &&
        !sameTrack &&
        !audioGraphRef.current &&
        !audio.paused
      ) {
        crossfadeGhost = startCrossfadeGhost(audio)
      }

      // 先停掉旧音源，再切标题/索引。否则解析失败回滚时旧歌仍在响，而界面已经显示新歌（"标题切了声音没切"的根因）。
      try {
        audio.pause()
      } catch (_) {}

      // 意图先行：标题/索引立刻指向目标曲目，进度归零；缓冲期屏蔽旧曲残留的进度回填
      setCurrentIndex(index)
      if (!preserveProgress) {
        setCurrentTime(0)
        setDuration(0)
      }
      setIsBuffering(true)
      bufferingRef.current = true
      bufferingTokenRef.current = token

      let seekClip = null
      let cached = null // 本地文件重试复用首次解析结果，避免重复 IO
      let lastErr = null
      let succeeded = false
      // 在线音源第一次解析出的地址可能落在坏边缘节点或已过期；失败后必须重新解析，不能拿同一个 URL 连续重试。汽水实测同一个签名地址会连续报媒体错误，重新取流后换到另一个 CDN 节点即可正常出元数据。
      const isLocal = isLocalTrack(track)
      const maxAttempts = resolveAttemptLimit(track)
      try {
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          try {
            if (!cached || (attempt > 0 && !isLocal)) {
              cached = await resolveUrl(track, requestedQuality, attempt)
            }
            if (stale()) return
            // 均衡器接管期间，在线源必须带 CORS 才能出声；先由主进程看响应头，
            // 不支持就拆掉 EQ 再用干净元素播放，绝不让用户听到“静音的成功播放”。
            if (audioGraphRef.current) {
              const localMedia = isLocal || /^(local-audio|blob|file|data):/i.test(cached.url)
              if (localMedia) {
                audio.removeAttribute('crossorigin')
              } else {
                const eqSafe = await canUseWebAudio(cached.url)
                if (stale()) return
                if (!eqSafe) {
                  teardownEqRef.current?.(false)
                  audio = audioRef.current
                  if (!audio) return
                  setToast?.({ text: '当前在线音源不支持均衡器，已自动关闭' })
                } else {
                  audio.crossOrigin = 'anonymous'
                }
              }
            }
            audio.src = cached.url
            if (cached.clipStartMs) {
              // 汽水试听段：只有拿到的是“整首音频”时才需要按片段起点跳转。
              // 车机接口经常直接返回 30/60 秒的试听文件（preview=true），这个文件本身
              // 已经从副歌开始，再按整首歌的 clipStartMs 跳转会被 clamp 到文件末尾，表现为“一开播就 ended/下一首”。因此预览文件必须从 0 开始。
              seekClip = () => {
                audio.removeEventListener('loadedmetadata', seekClip)
                if (!valid()) return
                try {
                  if (isPreviewClip(cached, audio.duration)) return
                  const clipSec = cached.clipStartMs / 1000
                  const mediaSec = Number.isFinite(audio.duration) ? audio.duration : 0
                  const max = mediaSec > 0 ? Math.max(0, mediaSec - 0.1) : clipSec
                  audio.currentTime = Math.min(clipSec, max)
                } catch (_) {}
              }
              audio.addEventListener('loadedmetadata', seekClip)
              // 有些源设置 src 后 metadata 已经在缓存里同步可读，事件不会再补发：这时要立即补 seek，否则试听段会从 0 秒前奏开始。
              if (audio.readyState >= 1) {
                seekClip()
                seekClip = null
              }
            }
            // 等"可播"信号而非只等 play 被调用——加载期间收到新切歌指令时，令牌变化会让本次结果作废，不会把旧曲从头重播当成"切歌成功"。
            // 实时切音质时只加载、不自动起播；暂停态必须保持暂停。
            let playRejected = null
            await new Promise((resolve, reject) => {
              if (!valid()) return reject(new Error('已取消'))
              let done = false
              const cleanup = () => {
                if (done) return
                done = true
                clearTimeout(timer)
                audio.removeEventListener('canplay', onReady)
                audio.removeEventListener('loadedmetadata', onReady)
                audio.removeEventListener('error', onError)
              }
              const onReady = () => {
                cleanup()
                // play 被浏览器拒绝时 canplay 仍可能触发；这里必须把假成功拦住
                if (playRejected) reject(playRejected)
                else resolve()
              }
              const onError = () => {
                cleanup()
                reject(new Error('音频解码失败'))
              }
              const timer = setTimeout(() => {
                cleanup()
                reject(new Error('音频加载超时'))
              }, 10000)
              if (autoplay) {
                audio.addEventListener('canplay', onReady)
                audio.addEventListener('error', onError)
                const p = audio.play()
                if (p && typeof p.catch === 'function')
                  p.catch((e) => {
                    playRejected = e || new Error('起播被阻止')
                    cleanup()
                    reject(playRejected)
                  })
              } else {
                // preload="metadata" 的音频元素会主动取元数据，不会因为没有 play 而停在 0
                audio.addEventListener('loadedmetadata', onReady)
                audio.addEventListener('error', onError)
                if (audio.readyState >= 1) onReady()
              }
            })
            if (stale()) return
            // 真正可播：解除缓冲、写历史（只在确认能播后写入）。
            // canplay 可能早于 loadedmetadata：已经拿到 metadata 就立即补 seek，否则保留监听等 loadedmetadata；不能在这里无条件移除。
            if (seekClip && audio.readyState >= 1) {
              seekClip()
              seekClip = null
            }
            // 续播：解析成功后跳到保存的断点。放在 canplay 之后，元素已可 seek。
            if (startAt > 0) {
              const max = Number.isFinite(audio.duration) ? Math.max(0, audio.duration) : startAt
              const at = Math.min(startAt, max)
              try {
                audio.currentTime = at
              } catch (_) {}
              setCurrentTime(at)
            }
            bufferingRef.current = false
            setIsBuffering(false)
            setIsPlaying(autoplay)
            if (crossfadeGhost) crossfadeGhost.fadeOut(crossfadeMs)
            // 切歌淡入：交叉淡化开启时新曲与旧曲同长淡入；否则沿用普通淡入档位。
            try {
              const fadeMs = crossfadeGhost
                ? Math.max(Number(fadeInMsRef?.current) || 0, crossfadeMs)
                : Number(fadeInMsRef?.current) || 0
              const target = Number(audio.volume)
              if (autoplay && fadeMs > 0 && target > 0) {
                if (audio.__xxFadeRaf) cancelAnimationFrame(audio.__xxFadeRaf)
                audio.volume = 0
                const started = performance.now()
                const tick = (now) => {
                  if (audioRef.current !== audio) return
                  const k = Math.min(1, (now - started) / fadeMs)
                  audio.volume = Math.max(0, Math.min(1, target * k))
                  if (k < 1) audio.__xxFadeRaf = requestAnimationFrame(tick)
                  else audio.__xxFadeRaf = 0
                }
                audio.__xxFadeRaf = requestAnimationFrame(tick)
              }
            } catch (_) {}
            autoSkipChainRef.current = 0
            // 重试期间前一次坏源可能已经通过全局 error 监听写入过“播放失败”
            // 本次已经确认可播，必须把旧错误清掉，否则界面会停在失败态而实际在播。
            setPlayErr('')
            // 断点已被消费（本次起播带 startAt，或普通切歌已归零），清掉旧值，避免之后清空队列/删除当前曲再点播放时把上一首的断点套到新曲上。
            restoreSeekRef.current = 0
            setHistory((h) =>
              [track, ...h.filter((t) => baseKey(t.key) !== baseKey(track.key))].slice(0, 100),
            )
            succeeded = true
            // 真正起播后才把完整远程文件交给缓存：试听片段、本地文件和失败的地址都不落盘。
            // 缓存是后台旁路，Promise 失败不会影响本次播放。
            if (!isLocal) {
              cacheResolvedAudio(track, cached.quality || requestedQuality?.[track.source], cached.url, {
                preview: cached.preview,
                clipStartMs: cached.clipStartMs,
              })
            }
            // 后台预热下一首的取流地址：不阻塞当前起播，等用户点下一首时直接命中缓存。
            // 失败静默忽略，真正播放时仍走完整重试链路。
            if (!isLocal) {
              const next = playlistRef.current?.[index + 1]
              // 汽水 CDN 同一签名地址可能是坏节点，未经验证的预取反而会把坏地址写进缓存
              // 汽水仍按点击时实时取流 + 失败重取，QQ/网易/落雪才做后台预热。
              if (next && next.source && next.source !== 'local' && next.source !== 'qishui') {
                setTimeout(() => {
                  resolveUrl(next, requestedQuality, 0).catch(() => {})
                }, 0)
              }
            }
            // 明确返回成功，reloadCurrent 才能区分起播失败。
            return true
          } catch (e) {
            if (!valid()) return
            lastErr = e
            // 音源已经明确说“没有可播地址/无版权/未登录”：再换五次地址也不会变，直接结束并报错，避免用户等十几秒才看到同一个结果。
            if (isDefinitiveResolveError(e)) break
            // 这次地址已确认不可用（可能是缓存里的旧节点），先清掉再重试。
            if (!isLocal) invalidateResolvedUrl(track)
            if (attempt < maxAttempts - 1) {
              // 每次重试前都要摘掉试听段 seek 监听并停掉当前坏源
              // 否则下一个 src 会和旧监听抢 currentTime，坏源的 error 态也可能残留。
              if (seekClip) {
                audio.removeEventListener('loadedmetadata', seekClip)
                seekClip = null
              }
              audio.pause()
              await new Promise((r) => setTimeout(r, 300))
              // 等待期间令牌可能已失效，不再继续重试。
              if (!valid()) return
            }
          }
        }
      } finally {
        // 令牌可能已被新一次切歌作废，但监听函数是本次闭包自己的引用，一律摘掉都不误伤。
        // 只有「成功且还没拿到 metadata」才需要保留监听；失败/回滚时必须摘掉，否则回滚后的旧曲会收到 loadedmetadata，被套上失败曲的试听片段起点。
        if (seekClip && (!succeeded || !valid())) audio.removeEventListener('loadedmetadata', seekClip)
      }
      if (stale()) return
      // 新曲彻底失败时，旧曲影子必须立刻收掉；否则回滚后的主音源会和影子
      // 同时播放同一首旧歌，出现回声。
      crossfadeGhost?.cancel?.()
      // 彻底失败：完整回滚到切歌前——音源、进度、索引、缓冲态、播放态、时长
      bufferingRef.current = false
      setIsBuffering(false)
      let restored = false
      if (prevSrc) {
        try {
          audio.src = prevSrc
          restored = true
          if (Number.isFinite(prevTime) && prevTime > 0) {
            // 回滚监听也要认令牌：若期间用户已点了别的歌，不能把旧进度套到新曲上
            const dropRestore = () => audio.removeEventListener('loadedmetadata', restore)
            const restore = () => {
              dropRestore()
              audio.removeEventListener('error', dropRestore)
              if (!valid()) return
              try {
                audio.currentTime = prevTime
              } catch (_) {}
            }
            if (audio.readyState >= 1) restore()
            else {
              audio.addEventListener('loadedmetadata', restore)
              // 坏源永远不触发 loadedmetadata 时，error 也要把监听摘掉。
              audio.addEventListener('error', dropRestore, { once: true })
            }
          }
        } catch (_) {
          restored = false
        }
      } else {
        // 没有可回滚的旧源：必须把失败源撤掉，否则 togglePlay 会反复尝试同一个坏地址。
        try {
          audio.removeAttribute('src')
          audio.load()
        } catch (_) {}
      }
      // 回滚期间用户已经切了新歌：当前状态属于新 attempt，旧流程不得再写索引/失败引用/错误。
      if (!valid()) return
      setCurrentIndex(prevIndex)
      setDuration(prevDuration)
      setIsPlaying(false)
      if (restored && !prevPaused) {
        // 回滚时先等 metadata 把进度 seek 回去，再 play，避免先漏出 0 秒开头。
        if (Number.isFinite(prevTime) && prevTime > 0 && audio.readyState < 1) {
          await new Promise((resolve) => {
            let done = false
            const finish = () => {
              if (done) return
              done = true
              audio.removeEventListener('loadedmetadata', finish)
              resolve()
            }
            audio.addEventListener('loadedmetadata', finish)
            setTimeout(finish, 1000)
          })
          if (!valid()) return
        }
        // 回滚前旧歌在播：恢复音源后继续播，否则用户会看到"回滚了但没声"
        try {
          await audio.play()
        } catch (_) {}
        if (!valid()) return
        setIsPlaying(!audio.paused)
      }
      if (!valid()) return
      failedTrackRef.current = { track, index }
      setPlayErr('播放失败：' + (lastErr?.message || lastErr || '音频加载失败'))
      // 自动跳过：只在这种“完整重试后仍失败”的终态触发，避开音频 error 的闪报。
      // 最多连续跳 3 首，否则整队列无源时会对每一首循环重试。
      if (autoSkipFailedRef?.current && (playlistRef.current?.length || 0) > 1) {
        if (autoSkipChainRef.current >= 3) {
          autoSkipChainRef.current = 0
        } else {
          autoSkipChainRef.current += 1
          setTimeout(() => {
            if (!valid()) return
            nextTrackRef?.current?.({ autoSkip: true })
          }, 600)
        }
      }
    },
    [
      audioGraphRef,
      audioQualityRef,
      audioRef,
      autoSkipFailedRef,
      cacheResolvedAudio,
      fadeInMsRef,
      crossfadeMsRef,
      setToast,
      invalidateResolvedUrl,
      nextTrackRef,
      bufferingRef,
      currentIndexRef,
      failedTrackRef,
      playlistRef,
      playTokenRef,
      resolveUrl,
      restoreSeekRef,
      setCurrentIndex,
      setCurrentTime,
      setDuration,
      setHistory,
      setIsBuffering,
      setIsPlaying,
      setPlayErr,
      teardownEqRef,
    ],
  )

  const playAt = useCallback(
    (i) => {
      const t = playlistRef.current[i]
      if (t) play(t, i)
    },
    [play, playlistRef],
  )

  // 播放失败后的重试：复用失败时的曲目与索引，重新走完整解析链路。
  const retryPlay = useCallback(() => {
    const f = failedTrackRef.current
    if (f) play(f.track, f.index)
  }, [play, failedTrackRef])

  // 实时切音质：当前曲目按新档位重新解析、重新取流，但保留进度和播放/暂停态。
  // 只在当前音源与调用方匹配时由 App 触发；不改变队列，也不把"下一首"作为生效边界。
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

  // 删掉"正在播放的那一首"的统一收尾：作废令牌、收回缓冲、停音源、索引归 -1、进度归零。
  // 单曲删、批量删、本地库删三个入口共用这一份收尾。
  // 若缺少统一处理，删当前曲后可能停在「取流中」，或索引与进度未复位。
  const resetCurrentAfterRemoval = useCallback(() => {
    ++playTokenRef.current
    bufferingRef.current = false
    bufferingTokenRef.current = 0
    setIsBuffering(false)
    if (audioRef.current) {
      cancelCrossfade(audioRef.current)
      audioRef.current.pause()
      // 用 removeAttribute + load 而不是只写 src=''：避免部分浏览器把空 src
      // 当成一次真实加载失败，触发 onError 的“播放失败”错误态。
      try {
        audioRef.current.removeAttribute('src')
        audioRef.current.load()
      } catch (_) {}
    }
    failedTrackRef.current = null
    setPlayErr('')
    setCurrentIndex(-1)
    setIsPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    restoreSeekRef.current = 0 // 删当前曲时一并清断点，防止残留断点套到下一首
    resetShuffleBag()
  }, [
    audioRef,
    bufferingRef,
    failedTrackRef,
    playTokenRef,
    resetShuffleBag,
    restoreSeekRef,
    setCurrentIndex,
    setCurrentTime,
    setDuration,
    setIsBuffering,
    setIsPlaying,
    setPlayErr,
  ])

  // 删除队列项时同步播放上下文。队列与上下文可能已经分叉（enqueue / playNext
  // 只动队列），因此不能拿队列下标直接删上下文，而要按歌曲 key 找到同一首再删。
  const dropCtxTrack = useCallback(
    (track) => {
      const ctx = playContextRef.current
      if (!ctx?.list?.length || !track?.key) return
      const k = baseKey(track.key)
      const at = ctx.list.findIndex((t) => baseKey(t.key) === k)
      if (at < 0) return
      playContextRef.current = { ...ctx, list: [...ctx.list.slice(0, at), ...ctx.list.slice(at + 1)] }
    },
    [playContextRef],
  )

  // 从队列移除指定曲目；正在播放的那首被移除时暂停并归零
  const removeFromQueue = useCallback(
    (i) => {
      if (!Number.isInteger(i) || i < 0 || i >= playlistRef.current.length) return
      const cur = currentIndexRef.current
      const removed = playlistRef.current[i]
      const next = playlistRef.current.filter((_, idx) => idx !== i)
      setPlaylist(next)
      // 删除后把该 key 从批量选择里摘掉，否则选择计数残留、全选状态错。
      if (removed?.key) {
        setQueueSelected((prev) => {
          if (!prev.has(removed.key)) return prev
          const sel = new Set(prev)
          sel.delete(removed.key)
          return sel
        })
      }
      // 同步播放上下文，避免 next / prev 按旧快照切到已删除的曲目。
      dropCtxTrack(removed)
      resetShuffleBag()
      if (i === cur) {
        resetCurrentAfterRemoval()
      } else if (cur >= 0 && i < cur) {
        const ci = currentIndexRef.current - 1
        setCurrentIndex(ci)
      }
    },
    [
      resetCurrentAfterRemoval,
      dropCtxTrack,
      playlistRef,
      setPlaylist,
      currentIndexRef,
      resetShuffleBag,
      setCurrentIndex,
      setQueueSelected,
    ],
  )

  // 清空队列必须连播放上下文、索引、audio.src 一起清，否则空态按播放还能续播旧歌
  const clearQueue = useCallback(() => {
    ++playTokenRef.current
    if (audioRef.current) {
      cancelCrossfade(audioRef.current)
      audioRef.current.pause()
      try {
        audioRef.current.removeAttribute('src')
        audioRef.current.load()
      } catch (_) {}
    }
    setPlaylist([])
    playContextRef.current = { list: [], ctxId: '', id: '', random: false, bagKey: '' }
    failedTrackRef.current = null
    setPlayErr('')
    resetShuffleBag()
    setCurrentIndex(-1)
    setIsPlaying(false)
    setIsBuffering(false)
    bufferingRef.current = false
    bufferingTokenRef.current = 0
    setCurrentTime(0)
    setDuration(0)
    restoreSeekRef.current = 0 // 清空队列时一并清断点
  }, [
    audioRef,
    bufferingRef,
    failedTrackRef,
    playContextRef,
    playTokenRef,
    resetShuffleBag,
    restoreSeekRef,
    setCurrentIndex,
    setCurrentTime,
    setDuration,
    setIsBuffering,
    setIsPlaying,
    setPlayErr,
    setPlaylist,
  ])

  // 队列批量删除：按曲目 key 选中，删除后按 key 重定位当前项，
  // 避免依赖会随删除或排序漂移的下标。
  const removeSelectedFromQueue = useCallback(
    (keys) => {
      const list = playlistRef.current
      const del = new Set(Array.isArray(keys) ? keys.filter(Boolean) : [])
      if (!del.size) return
      const removedTracks = list.filter((t) => del.has(t.key))
      if (!removedTracks.length) return
      const cur = currentIndexRef.current
      const curTrack = cur >= 0 ? list[cur] : null
      const next = list.filter((t) => !del.has(t.key))
      setPlaylist(next)
      // 批量删同样按 key 同步上下文：队列下标与上下文下标一旦分叉就会删错
      removedTracks.forEach(dropCtxTrack)
      resetShuffleBag()
      if (curTrack && del.has(curTrack.key)) {
        resetCurrentAfterRemoval()
      } else if (curTrack) {
        const ci = next.findIndex((t) => t.key === curTrack.key)
        if (ci >= 0) setCurrentIndex(ci)
        else resetCurrentAfterRemoval()
      }
      setQueueSelected(new Set())
      setQueueSelectMode(false)
    },
    [
      resetCurrentAfterRemoval,
      dropCtxTrack,
      playlistRef,
      setPlaylist,
      currentIndexRef,
      resetShuffleBag,
      setCurrentIndex,
      setQueueSelected,
      setQueueSelectMode,
    ],
  )

  // 队列拖拽排序：移动曲目并同步当前播放索引、上下文列表
  const moveTrackInQueue = useCallback(
    (from, to) => {
      if (from === to || from < 0 || to < 0) return
      const list = [...playlistRef.current]
      if (from >= list.length || to >= list.length) return
      const [item] = list.splice(from, 1)
      list.splice(to, 0, item)
      setPlaylist(list)
      // 队列只负责播放顺序，不把上下文列表覆盖成队列顺序。
      // 长度相同但顺序错配会串歌，也会让来源列表失去原貌。
      resetShuffleBag()
      const cur = currentIndexRef.current
      let ci = cur
      if (cur === from) ci = to
      else if (from < cur && to >= cur) ci = cur - 1
      else if (from > cur && to <= cur) ci = cur + 1
      if (ci !== cur) setCurrentIndex(ci)
    },
    [currentIndexRef, playlistRef, resetShuffleBag, setCurrentIndex, setPlaylist],
  )

  // 稳定的拖拽/批量选择回调，供 TrackRow memo 比较器按引用判断，避免每次 App 重渲染都重建
  // 跨列表拖拽（批 6）：dragstart 同时记下曲目本体与来源列表，拖到别处才知道"拖来的是谁、从哪来"
  const onDragStartStable = useCallback(
    (_e, idx, track, listId) => {
      dragIndexRef.current = idx
      dragTrackRef.current = track || null
      // 源页面不传 listId 时必须清掉上一次的归属，否则从歌单拖过一次后
      // 再拖搜索结果会把旧歌单当成源，落点变成随机挪动歌单曲目。
      dragListIdRef.current = listId || null
    },
    [dragIndexRef, dragListIdRef, dragTrackRef],
  )
  const onDragEndStable = useCallback(() => {
    dragIndexRef.current = null
    dragListIdRef.current = null
    dragTrackRef.current = null
  }, [dragIndexRef, dragListIdRef, dragTrackRef])
  // onDropQueue 见下方 enqueueTracks 之后（跨列表入队要用到它）
  const onDropPlaylist = useCallback(
    (_e, idx) => {
      const from = dragIndexRef.current
      const listId = dragListIdRef.current
      dragIndexRef.current = null
      if (from !== null && listId) moveTrackInPlaylist(listId, from, idx)
    },
    [moveTrackInPlaylist, dragIndexRef, dragListIdRef],
  )
  const toggleQueueSelect = useCallback(
    (key) =>
      setQueueSelected((prev) => {
        if (!key) return prev
        const next = new Set(prev)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      }),
    [setQueueSelected],
  )
  // 单行删除加二次确认，降低误触成本（批量删除走独立入口，不受影响）
  const confirmRemoveFromQueue = useCallback(
    async (idx) => {
      const t = playlistRef.current[idx]
      if (
        t &&
        (await confirm({
          title: '从队列移除？',
          message: `「${t.title}」将从当前播放队列移除。`,
          confirmText: '移除',
          danger: true,
        }))
      ) {
        // 确认框期间队列可能已被别处增删/排序，不能继续用点击时的 idx。
        const key = baseKey(t.key)
        const at = playlistRef.current.findIndex((x) => baseKey(x.key) === key)
        if (at >= 0) removeFromQueue(at)
      }
    },
    [removeFromQueue, playlistRef, confirm],
  )

  // 纯入队——去重追加到队尾，绝不切歌。右键「加入队尾」用它，与文案一致。
  const enqueueTracks = useCallback(
    (tracks) => {
      const input = Array.isArray(tracks) ? tracks.filter((t) => t && t.key) : []
      if (!input.length) return 0
      const existing = new Set(playlistRef.current.map((t) => baseKey(t.key)))
      const fresh = []
      for (const track of input) {
        const k = baseKey(track.key)
        // 输入自身也可能重复；不能只按“队列已存在”去重，否则一次传入两份会双双入队。
        if (existing.has(k)) continue
        existing.add(k)
        fresh.push(track)
      }
      if (!fresh.length) return 0
      const oldLength = playlistRef.current.length
      const next = [...playlistRef.current, ...fresh]
      setPlaylist(next)
      // 入队只是尾部追加，已有下标不变；把新增曲目追加进洗牌袋即可，不能每次清空袋子，否则“猜你想听”/随机播放会丢掉已经走过的序列。
      // 注意：这个参数由 App 传入的是 bag 对象本身，不是 ref，不能再取 .current。
      const bag = shuffleBagRef
      if (bag && Array.isArray(bag.order) && bag.order.length === oldLength) {
        const appended = shuffledIndices(fresh.length).map((i) => oldLength + i)
        bag.order.push(...appended)
      } else {
        // 袋子与旧队列长度不一致，旧下标已不可信，只能重建（下次 nextTrack 会重建）。
        resetShuffleBag()
      }
      return fresh.length
    },
    [playlistRef, resetShuffleBag, setPlaylist, shuffleBagRef],
  )

  // 跨列表拖拽。队列页行落点有两种语义——
  // 同队列内拖动 = 排序；从别的列表拖来 = 插到该行位置（纯入队、不切歌）。
  // 两者都必须带着"当前播放索引"一起走，否则拖完当前曲会莫名跳到别首。
  const onDropQueue = useCallback(
    (_e, idx) => {
      const from = dragIndexRef.current
      const srcList = dragListIdRef.current
      const tr = dragTrackRef.current
      dragIndexRef.current = null
      dragTrackRef.current = null
      if (srcList && srcList !== 'queue' && tr) {
        const list = [...playlistRef.current]
        const existing = new Set(list.map((t) => baseKey(t.key)))
        if (existing.has(baseKey(tr.key))) return // 已在队列：不重复加，也不打断排序
        const at = Math.max(0, Math.min(idx ?? list.length, list.length))
        list.splice(at, 0, tr)
        setPlaylist(list)
        resetShuffleBag()
        const cur = currentIndexRef.current
        if (cur != null && at <= cur) {
          const ci = cur + 1
          setCurrentIndex(ci)
        }
        return
      }
      if (from !== null) moveTrackInQueue(from, idx)
    },
    [
      moveTrackInQueue,
      dragIndexRef,
      dragListIdRef,
      dragTrackRef,
      playlistRef,
      setPlaylist,
      resetShuffleBag,
      currentIndexRef,
      setCurrentIndex,
    ],
  )

  // 侧栏「播放队列」落点：纯入队到队尾，绝不切歌（与右键「加入队尾」同口径）
  const dropOnQueue = useCallback(() => {
    const tr = dragTrackRef.current
    const srcList = dragListIdRef.current
    dragTrackRef.current = null
    dragIndexRef.current = null
    if (!tr || srcList === 'queue') return 0
    return enqueueTracks([tr])
  }, [enqueueTracks, dragTrackRef, dragIndexRef, dragListIdRef])

  const addAndPlay = useCallback(
    (tracks) => {
      const input = Array.isArray(tracks) ? tracks.filter((t) => t && t.key) : []
      if (!input.length) return
      // 先对输入自身去重，再与队列比较；不能只按队列已有项过滤。
      const wanted = []
      const wantedKeys = new Set()
      for (const track of input) {
        const k = baseKey(track.key)
        if (wantedKeys.has(k)) continue
        wantedKeys.add(k)
        wanted.push(track)
      }
      if (!wanted.length) return
      const existing = new Set(playlistRef.current.map((t) => baseKey(t.key)))
      const fresh = wanted.filter((t) => !existing.has(baseKey(t.key)))
      const requestedKey = baseKey(wanted[0].key)
      if (fresh.length) {
        const next = [...playlistRef.current, ...fresh]
        setPlaylist(next)
        resetShuffleBag()
      }
      // 语义是“播用户请求的第一首”，不是“播第一个新增项”。
      // 请求首项已在队列时也要定位到它，而不是改播后面刚追加的歌。
      const idx = playlistRef.current.findIndex((t) => baseKey(t.key) === requestedKey)
      if (idx >= 0) playAt(idx)
    },
    [playAt, playlistRef, resetShuffleBag, setPlaylist],
  )

  // 播放全部 / 随机播放全部——整列表入列并从第一首开始，同时设为播放上下文。
  // 注意：依赖数组 [addAndPlay] 在渲染时立即读取该变量，因此必须定义在 addAndPlay 之后，否则会触发 JS 暂时性死区（Cannot access before
  // initialization）导致整个 App 白屏。
  const playAll = useCallback(
    (tracks, random) => {
      // 页面列表可能混入 null；同时按 baseKey 去掉列表自身的重复项。
      const seen = new Set()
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
      play(list[startIdx], startIdx)
    },
    [play, playContextRef, resetShuffleBag, setPlayMode, setPlaylist],
  )
  const shuffleAll = useCallback((tracks) => playAll(tracks, true), [playAll])

  // 从任意列表的某首歌开始播放：登记该列表为播放上下文，然后把歌入列并播放。
  // ctxList 为该列表的全部曲目（已转成 track），index 为点击的那首。
  const playFromList = useCallback(
    (ctxList, index, options) => {
      if (!Array.isArray(ctxList) || !ctxList.length || index < 0 || index >= ctxList.length) return
      const clicked = ctxList[index]
      if (!clicked || !clicked.key) return
      // 列表可能有重复/空 key。上下文和队列必须使用同一份按 key 去重后的列表，否则重复 key 会让队列 index 与上下文 index 分叉，切歌时找不到/切错。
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
      const primeShuffleBag = () => {
        // 洗牌袋定位：让随机序列的游标始终跟随「本次真正要播的这首歌」。
        // 重建/重置队列后必须再 prime，不能被 resetShuffleBag 清掉。
        if (!options?.random || !options?.bagKey) return
        if (shuffleBagRef.key !== options.bagKey || shuffleBagRef.order.length !== list.length) {
          shuffleBagRef.key = options.bagKey
          shuffleBagRef.order = shuffledIndices(list.length)
        }
        const at = shuffleBagRef.order.indexOf(targetIndex)
        if (at >= 0) shuffleBagRef.pos = at
      }
      // 用户主动点歌：把「从哪点的那个列表」整体设为播放队列，从点击的那首开始播，这样播放队列页显示的就是该列表全部歌曲，而不是只有点的那一首。
      if (options?.replaceQueue) {
        resetShuffleBag()
        setPlaylist(list)
        primeShuffleBag()
        play(track, targetIndex)
        return
      }
      // 非替换入口保留旧行为：已存在则跳过，否则追加到队尾。
      const existing = new Set(playlistRef.current.map((t) => baseKey(t.key)))
      if (existing.has(trackKey)) {
        const idx = playlistRef.current.findIndex((t) => baseKey(t.key) === trackKey)
        if (idx >= 0) playAt(idx)
      } else {
        resetShuffleBag()
        const next = [...playlistRef.current, track]
        setPlaylist(next)
        primeShuffleBag()
        play(track, next.length - 1)
      }
    },
    [play, playAt, playContextRef, playlistRef, resetShuffleBag, setPlaylist, shuffleBagRef],
  )

  const nextTrack = useCallback(
    (options) => {
      // 队列是播放顺序的唯一真相源。页面上下文列表只用于展示与来源描述，
      // 不能用它的下标切歌，否则 playNext / enqueue / 拖拽后会切回旧列表。
      const list = playlistRef.current || []
      if (!Array.isArray(list) || !list.length) return
      const cur = currentIndexRef.current
      const pos = Number.isInteger(cur) && cur >= 0 && cur < list.length ? cur : -1
      // 顺序模式（播完即停）：自然播到队列最后一首时停止，不循环回第一首。
      // 手动点"下一曲"不受此限——用户主动操作仍可循环。
      if (options?.natural && playMode === 'order' && (pos < 0 || pos === list.length - 1)) {
        const audio = audioRef.current
        if (audio) {
          cancelCrossfade(audio)
          audio.pause()
          try {
            audio.currentTime = 0
          } catch (_) {}
        }
        setIsPlaying(false)
        return
      }
      const ctx = playContextRef.current || {}
      let nextPos
      if (ctx.random && ctx.bagKey && list.length > 1) {
        // “猜你想听”这类不放回洗牌：袋子必须与当前队列完全匹配。
        // 队列被插队/删歌/拖拽后旧下标会串歌，长度或 key 不匹配就重建。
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
        if (!Number.isInteger(nextPos) || nextPos < 0 || nextPos >= list.length) {
          nextPos = pos < 0 ? 0 : (pos + 1) % list.length
        }
      } else if (shuffle && list.length > 1) {
        do {
          nextPos = Math.floor(Math.random() * list.length)
        } while (nextPos === pos)
        // 记录全局随机走过的下标，上一首才能沿真实洗牌历史回退，而不是简单回到队列里的前一首。
        const bag = shuffleBagRef
        if (bag) {
          if (!Array.isArray(bag.history)) bag.history = []
          if (pos >= 0) bag.history.push(pos)
          if (bag.history.length > 200) bag.history.shift()
        }
      } else {
        nextPos = pos < 0 ? 0 : (pos + 1) % list.length
      }
      play(list[nextPos], nextPos)
    },
    [
      shuffle,
      playMode,
      play,
      audioRef,
      currentIndexRef,
      playContextRef,
      playlistRef,
      setIsPlaying,
      shuffleBagRef,
    ],
  )

  const prevTrack = useCallback(() => {
    const list = playlistRef.current || []
    if (!Array.isArray(list) || !list.length) return
    const cur = currentIndexRef.current
    const bag = shuffleBagRef
    const ctx = playContextRef.current || {}
    let prevPos = null
    // “猜你想听”不放回洗牌：沿袋子往前退一格。
    if (
      ctx.random &&
      ctx.bagKey &&
      bag &&
      bag.key === ctx.bagKey &&
      bag.order.length === list.length &&
      Number.isInteger(bag.pos)
    ) {
      if (bag.pos > 0) prevPos = bag.order[bag.pos - 1]
      else prevPos = bag.order[list.length - 1]
      if (Number.isInteger(prevPos) && prevPos >= 0 && prevPos < list.length)
        bag.pos = bag.order.indexOf(prevPos)
    }
    // 全局随机：优先沿 nextTrack 记录的真实历史回退。
    if (prevPos == null && shuffle && Array.isArray(bag?.history) && bag.history.length) {
      const h = bag.history.pop()
      if (Number.isInteger(h) && h >= 0 && h < list.length) prevPos = h
    }
    if (prevPos == null) {
      // 当前索引失效时从队尾进入，不退回到来源列表的旧位置。
      prevPos = !Number.isInteger(cur) || cur <= 0 ? list.length - 1 : cur - 1
    }
    play(list[prevPos], prevPos)
  }, [play, currentIndexRef, playlistRef, playContextRef, shuffle, shuffleBagRef])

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
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => {
          // 暂停态续播失败（多为签名地址失效）：重新解析并重试当前曲目
          const t = playlistRef.current[currentIndexRef.current]
          if (t) play(t, currentIndexRef.current)
        })
    } else {
      cancelCrossfade(audio)
      audio.pause()
      setIsPlaying(false)
    }
  }, [play, audioRef, currentIndexRef, playlistRef, restoreSeekRef, setIsPlaying])

  return {
    play,
    playAt,
    retryPlay,
    reloadCurrent,
    resetCurrentAfterRemoval,
    removeFromQueue,
    clearQueue,
    removeSelectedFromQueue,
    moveTrackInQueue,
    onDragStartStable,
    onDragEndStable,
    onDropQueue,
    onDropPlaylist,
    dropOnQueue,
    toggleQueueSelect,
    confirmRemoveFromQueue,
    enqueueTracks,
    addAndPlay,
    playAll,
    shuffleAll,
    playFromList,
    nextTrack,
    prevTrack,
    togglePlay,
  }
}
