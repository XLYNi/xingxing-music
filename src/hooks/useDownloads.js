/* 把 App.jsx 里的下载状态机收进独立 hook。负责下载列表、进度/任务表、下载入库、取消；播放队列与本地曲库通过显式参数注入，避免 App 继续膨胀成所有领域状态的集散地。 */
import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { toLocalTrack } from '../lib/trackParse.js'
import { errorText } from '../lib/errorText.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../lib/audioQuality.ts').AudioQualityBySource} AudioQualityBySource */
/** @typedef {import('../types/settings').ToastMessage} ToastMessage */
/**
 * @typedef {Object} DownloadFile
 * @property {string} path
 * @property {string} name
 * @property {number} [size]
 * @property {number} [mtime]
 */
/**
 * @typedef {Object} DownloadTask
 * @property {string} id 曲目键（任务表的键，也是取消入口）
 * @property {string} [jobId] 主进程 sha1 任务 id，进度事件到达后才有值
 * @property {string} title
 * @property {string} artist
 * @property {number} progress
 * @property {'queued' | 'active' | 'done' | 'cancelling'} state
 */
/**
 * @typedef {Object} DownloadProgressPayload
 * @property {string} [id] 主进程 sha1 任务 id
 * @property {string} [key] 渲染层下发的曲目键，主进程原样回传
 * @property {number} [received]
 * @property {number} [total]
 * @property {'queued' | 'done' | 'active' | 'cancelling'} [state]
 */
/**
 * @typedef {Object} DownloadResult
 * @property {boolean} [ok]
 * @property {boolean} [cancelled]
 * @property {boolean} [preview]
 * @property {boolean} [definitive] 主进程判定为确定性失败（无版权/未登录/磁盘错误等），重启后不应自动续跑
 * @property {string} [msg]
 * @property {string} path
 * @property {string} name
 */
/**
 * @typedef {Track & { attempts?: number }} PendingTrack
 */
/**
 * @typedef {{
 *   audioQuality: AudioQualityBySource,
 *   localLibraryRef: import('react').MutableRefObject<Track[]>,
 *   localLibraryLoadedRef: import('react').MutableRefObject<boolean>,
 *   persistLocalLibrary: (tracks: Track[]) => boolean | void,
 *   setToast: (toast: ToastMessage) => void,
 *   appendToQueue: (tracks: Track[]) => void,
 * }} DownloadsArgs
 */

// 未完成下载只保存“重新取流需要的最小字段”。体积大的歌词/展示字段不落 localStorage，
// 避免 100 首排队任务把 5MB 配额吃满。重启后等本地曲库加载完再自动续跑。
// 记录失败次数的条目在达到上限后不再自动恢复，避免断网/源站故障的任务每次启动都重跑。
const PENDING_DOWNLOADS_KEY = 'xx-pending-downloads-v1'
const PENDING_MAX_ATTEMPTS = 2
/** @param {unknown} t @returns {number} */
const pendingAttemptsOf = (t) =>
  Math.max(0, Math.floor(Number(t && typeof t === 'object' && 'attempts' in t ? t.attempts : 0) || 0))
/** @param {Track} track */
const slimPendingTrack = (track) => ({
  key: track.key,
  source: track.source,
  mid: track.mid,
  platform: track.platform,
  musicInfo: track.musicInfo,
  title: track.title,
  artist: track.artist,
  album: track.album,
  duration: track.duration,
  image: track.image,
})
/** @param {unknown} t @returns {t is PendingTrack} */
const isPendingTrack = (t) =>
  !!t &&
  typeof t === 'object' &&
  'key' in t &&
  typeof t.key === 'string' &&
  'source' in t &&
  typeof t.source === 'string' &&
  t.source !== 'local'
/** @returns {PendingTrack[]} */
const readPendingDownloads = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_DOWNLOADS_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return /** @type {PendingTrack[]} */ (
      raw.filter((t) => isPendingTrack(t) && pendingAttemptsOf(t) < PENDING_MAX_ATTEMPTS).slice(0, 500)
    )
  } catch (_) {
    return []
  }
}
/** @param {PendingTrack[]} list */
const writePendingDownloads = (list) => {
  try {
    localStorage.setItem(PENDING_DOWNLOADS_KEY, JSON.stringify(list.slice(0, 500)))
  } catch (_) {}
}

/** @param {DownloadsArgs} args */
export default function useDownloads({
  audioQuality,
  localLibraryRef,
  localLibraryLoadedRef,
  persistLocalLibrary,
  setToast,
  appendToQueue,
}) {
  const [downloads, setDownloads] = useState(/** @type {DownloadFile[]} */ ([]))
  const [downloadsLoading, setDownloadsLoading] = useState(false)
  const [downloadErr, setDownloadErr] = useState('')
  const failedDownloadRef = useRef(/** @type {Track | null} */ (null))
  const [downloading, setDownloading] = useState(() => /** @type {Set<string>} */ (new Set()))
  const [downloadProgress, setDownloadProgress] = useState(
    () => /** @type {Map<string, number>} */ (new Map()),
  )
  // 下载任务面板的数据源（排队 / 下载中 / 取消中），与曲目 key 对齐。
  const [downloadTasks, setDownloadTasks] = useState(/** @type {Map<string, DownloadTask>} */ (new Map()))
  const downloadingRef = useRef(/** @type {Set<string>} */ (new Set())) // 正在下载的曲目 key，防同一首并发两路写盘
  const pendingRef = useRef(/** @type {PendingTrack[]} */ (readPendingDownloads())) // 未完成下载，供重启后续跑
  const resumeRef = useRef(false)

  /** @type {(track: Track) => void} */
  const rememberPending = useCallback((track) => {
    const key = String(track?.key || track?.mid || track?.title || '')
    if (!key) return
    const prev = pendingRef.current.find((t) => String(t.key) === key)
    const next = pendingRef.current.filter((t) => String(t.key) !== key)
    // 手动重试沿用已累计的失败次数，避免绕开「超过上限不再自动恢复」的保护。
    next.push({ ...slimPendingTrack(track), attempts: pendingAttemptsOf(prev) })
    pendingRef.current = next.slice(-500)
    writePendingDownloads(pendingRef.current)
  }, [])
  /** @type {(key: string) => void} */
  const forgetPending = useCallback((key) => {
    const id = String(key || '')
    if (!id) return
    const next = pendingRef.current.filter((t) => String(t.key) !== id)
    if (next.length === pendingRef.current.length) return
    pendingRef.current = next
    writePendingDownloads(next)
  }, [])
  // 可恢复的中断（断网、请求超时等）累计失败次数；达到上限就移出 pending，不再每次启动都续跑。
  /** @type {(key: string) => void} */
  const notePendingFailure = useCallback((key) => {
    const id = String(key || '')
    if (!id) return
    const idx = pendingRef.current.findIndex((t) => String(t.key) === id)
    if (idx < 0) return
    const attempts = pendingAttemptsOf(pendingRef.current[idx]) + 1
    /** @type {PendingTrack[]} */
    const next = pendingRef.current.slice()
    if (attempts >= PENDING_MAX_ATTEMPTS) next.splice(idx, 1)
    else next[idx] = { ...next[idx], attempts }
    pendingRef.current = next
    writePendingDownloads(next)
  }, [])

  /** @returns {Promise<DownloadFile[]>} */
  const refreshDownloads = useCallback(() => {
    const p = ElectronAPI()?.listDownloads?.()
    if (!p) {
      setDownloadsLoading(false)
      return Promise.resolve([])
    }
    setDownloadsLoading(true)
    return Promise.resolve(p)
      .then((list) => {
        const arr = /** @type {DownloadFile[]} */ (Array.isArray(list) ? list : [])
        setDownloads(arr)
        return arr
      })
      .catch(() => [])
      .finally(() => setDownloadsLoading(false))
  }, [])

  // 主进程边下边推进度；有 Content-Length 时显示百分比，无长度时先显示“下载中”。
  // 事件的键用主进程回传的 key（渲染层自己算的曲目键）：jobId 是主进程的 sha1，
  // 两边各自推导必然分叉，只用它记在任务上供取消用。
  useEffect(() => {
    const api = ElectronAPI()
    const off = api?.onDownloadProgress?.((/** @type {DownloadProgressPayload} */ p) => {
      const key = String(p?.key || '')
      if (!key) return
      const jobId = String(p?.id || '')
      const received = Math.max(0, Number(p?.received) || 0)
      const total = Math.max(0, Number(p?.total) || 0)
      const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0
      setDownloadProgress((cur) => {
        if (cur.get(key) === pct) return cur
        const next = new Map(cur)
        next.set(key, pct)
        return next
      })
      const state = p?.state === 'queued' || p?.state === 'done' ? p.state : 'active'
      setDownloadTasks((cur) => {
        const prev = cur.get(key)
        if (!prev) return cur
        const next = new Map(cur)
        next.set(key, { ...prev, jobId: jobId || prev.jobId, progress: pct, state })
        return next
      })
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [])

  /** @type {(track: Track, opts?: { quiet?: boolean }) => Promise<void>} */
  const downloadTrack = useCallback(
    async (track, opts = {}) => {
      const quiet = opts.quiet === true
      if (!track || track.source === 'local') return
      // 本地曲库还没读完时下载，nextLib 会基于不完整列表落盘
      // 与导入/删除共用同一条“加载完成前不写盘”的规则。
      if (!localLibraryLoadedRef.current) {
        if (!quiet) setToast({ text: '本地曲库正在加载，请稍后再下载' })
        return
      }
      const key = String(track.key || track.mid || track.title || '')
      if (!key) return
      if (downloadingRef.current.has(key)) {
        if (!quiet) setToast({ text: '这首正在下载中' })
        return
      }
      downloadingRef.current.add(key)
      const api = ElectronAPI()
      if (!api?.downloadTrack) {
        downloadingRef.current.delete(key)
        if (!quiet) {
          failedDownloadRef.current = track
          setDownloadErr('当前环境不支持下载')
        }
        return
      }
      if (!quiet) setDownloadErr('')
      rememberPending(track)
      setDownloading((cur) => new Set(cur).add(key))
      setDownloadProgress((cur) => new Map(cur).set(key, 0))
      setDownloadTasks((cur) =>
        new Map(cur).set(key, {
          id: key,
          jobId: '',
          title: track.title || track.name || '下载任务',
          artist: track.artist || '',
          progress: 0,
          state: 'queued',
        }),
      )
      let settled = false
      /** @type {DownloadResult | null} */
      let failure = null
      try {
        const res = /** @type {DownloadResult} */ (
          await api.downloadTrack(
            track,
            track.source ? /** @type {Record<string, string>} */ (audioQuality)[track.source] : undefined,
            // 曲目键由渲染层算一次并下发，主进程原样回传，避免两边兜底链不一致
            key,
          )
        )
        if (res?.cancelled) {
          settled = true
          if (!quiet) setToast({ text: '已取消下载' })
          return
        }
        if (!res?.ok) {
          failure = res || null
          throw new Error(res?.msg || '下载失败')
        }
        settled = true
        setDownloadErr('')
        failedDownloadRef.current = null
        // 使用主进程返回的真实文件名与扩展名（QQ / 汽水多为 m4a），避免硬编码 .mp3。
        // 保留在线曲目的标题/歌手/封面元数据。
        const local = /** @type {Track} */ ({
          key: 'local:' + res.path,
          source: 'local',
          path: res.path,
          title: track.title || res.name,
          artist: track.artist || '未知歌手',
          image: track.image,
          duration: track.duration,
        })
        // 落库并持久化，供"本地曲库"页重启后仍在
        // 不在 updater 里写盘：先算好最新整库，再交给唯一入口 persistLocalLibrary
        const libNow = localLibraryRef.current
        const nextLib = libNow.some((/** @type {Track} */ t) => t.key === local.key)
          ? libNow
          : [local, ...libNow]
        persistLocalLibrary(nextLib)
        // 只入队、不自动播放——下载不应打断用户正在听的歌。
        // 必须走播放内核的 enqueueTracks，让队列上下文与随机袋由唯一入口维护。
        if (typeof appendToQueue === 'function') appendToQueue([local])
        // 明确告知保存位置并提供打开入口，避免点完菜单后没有任何反馈。
        // 汽水当前可能只拿到试听文件，明确标注“试听片段”，不把它说成完整下载。
        if (!quiet) {
          setToast({
            text: (res.preview ? '已下载试听片段：' : '已下载：') + res.name,
            action: { label: '打开所在文件夹', onClick: () => ElectronAPI()?.revealInFolder?.(res.path) },
          })
        }
        await refreshDownloads()
      } catch (e) {
        if (!quiet) {
          failedDownloadRef.current = track
          setDownloadErr('下载失败：' + errorText(e))
        }
        // 确定性失败（无版权/未登录/磁盘错误等）直接摘掉，不再重启续跑；可恢复失败累计次数，超限自动放弃。
        if (!settled) {
          if (failure?.definitive === true) forgetPending(key)
          else notePendingFailure(key)
        }
      } finally {
        downloadingRef.current.delete(key)
        if (settled) forgetPending(key)
        // 多任务：只删这一首，其余仍在下载的任务保持"下载中"标签
        setDownloading((cur) => {
          if (!cur.has(key)) return cur
          const next = new Set(cur)
          next.delete(key)
          return next
        })
        setDownloadProgress((cur) => {
          if (!cur.has(key)) return cur
          const next = new Map(cur)
          next.delete(key)
          return next
        })
        setDownloadTasks((cur) => {
          if (!cur.has(key)) return cur
          const next = new Map(cur)
          next.delete(key)
          return next
        })
      }
    },
    [
      refreshDownloads,
      persistLocalLibrary,
      localLibraryRef,
      localLibraryLoadedRef,
      audioQuality,
      appendToQueue,
      setToast,
      rememberPending,
      forgetPending,
      notePendingFailure,
    ],
  )

  // 重启恢复：等本地曲库加载完再续跑，避免 nextLib 基于空列表落盘。
  // 只在本次进程第一次就绪时触发；队列里的任务会各自 rememberPending，完成后自动摘除。
  useEffect(() => {
    if (resumeRef.current) return undefined
    const tick = () => {
      if (resumeRef.current || !localLibraryLoadedRef.current) return false
      resumeRef.current = true
      const pending = readPendingDownloads()
      pendingRef.current = pending
      if (pending.length) {
        setToast({ text: `正在恢复 ${pending.length} 个未完成的下载` })
        setTimeout(() => {
          for (const track of pending) void downloadTrack(track, { quiet: true })
        }, 600)
      }
      return true
    }
    if (tick()) return undefined
    const timer = setInterval(() => {
      if (tick()) clearInterval(timer)
    }, 500)
    return () => clearInterval(timer)
  }, [downloadTrack, localLibraryLoadedRef, setToast])

  const retryDownload = useCallback(() => {
    const track = failedDownloadRef.current
    if (!track) {
      setToast({ text: '当前没有可重试的下载' })
      return
    }
    setDownloadErr('')
    void downloadTrack(track)
  }, [downloadTrack, setToast])

  // 批量下载：列表页「下载全部」共用。一次只提示总数，逐首静默入队，
  // 进度继续由下载任务面板展示，避免 50 首歌弹 50 个 toast。
  /** @type {(tracks: Track[]) => number} */
  const downloadTracks = useCallback(
    (tracks) => {
      const list = Array.isArray(tracks) ? tracks : []
      const seen = new Set()
      const fresh = list.filter((track) => {
        if (!track || track.source === 'local') return false
        const key = track.key || track.mid || track.title
        if (!key || seen.has(key) || downloadingRef.current.has(key)) return false
        seen.add(key)
        return true
      })
      if (!fresh.length) {
        setToast({ text: '没有可下载的在线歌曲' })
        return 0
      }
      for (const track of fresh) void downloadTrack(track, { quiet: true })
      setToast({ text: `已加入 ${fresh.length} 首下载队列，可在下载管理查看进度` })
      return fresh.length
    },
    [downloadTrack, setToast],
  )

  // 取消排队中/下载中的任务。主进程会 abort 请求并清掉 .part，这里先把按钮切成“取消中”，等 download-track 的返回把它从任务表移除。
  // 入参是渲染层的曲目键（任务表键）；真正发给主进程的是 jobId，
  // 进度事件还没到达时 jobId 为空，退回曲目键——主进程两张表都认。
  /** @type {(id: string) => Promise<void>} */
  const cancelDownload = useCallback(
    async (id) => {
      const taskId = String(id || '')
      if (!taskId) return
      const api = ElectronAPI()
      if (!api?.cancelDownload) {
        setToast({ text: '当前环境不支持取消下载' })
        return
      }
      const prev = downloadTasks.get(taskId)
      if (!prev || prev.state === 'cancelling') return
      const jobId = prev.jobId || ''
      setDownloadTasks((cur) => {
        const now = cur.get(taskId)
        if (!now || now.state === 'cancelling') return cur
        const next = new Map(cur)
        next.set(taskId, { ...now, state: 'cancelling' })
        return next
      })
      try {
        const res = await api.cancelDownload(jobId || taskId)
        if (!res?.ok) setToast({ text: res?.msg || '取消失败，任务可能已经结束' })
      } catch (e) {
        setToast({ text: '取消失败：' + errorText(e) })
      }
    },
    [setToast, downloadTasks],
  )

  const downloadsTracks = useMemo(
    () => downloads.map((f) => toLocalTrack({ path: f.path, name: f.name })),
    [downloads],
  )

  return {
    downloads,
    downloadsLoading,
    downloadTasks,
    cancelDownload,
    refreshDownloads,
    downloadsTracks,
    downloading,
    downloadProgress,
    downloadTrack,
    downloadTracks,
    downloadErr,
    retryDownload,
  }
}
