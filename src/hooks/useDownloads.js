/* 把 App.jsx 里的下载状态机收进独立 hook。负责下载列表、进度/任务表、下载入库、取消；播放队列与本地曲库通过显式参数注入，避免 App 继续膨胀成所有领域状态的集散地。 */
import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { ElectronAPI, baseKey } from '../lib/trackUtils.js'
import { toLocalTrack } from '../lib/trackParse.js'
import { playlistRef, setPlaybackPlaylist } from '../lib/playbackStore.js'

export default function useDownloads({
  audioQuality,
  localLibraryRef,
  localLibraryLoadedRef,
  persistLocalLibrary,
  shuffleBagRef,
  setToast,
  setPlayErr,
}) {
  const [downloads, setDownloads] = useState([])
  const [downloadsLoading, setDownloadsLoading] = useState(false)
  const [downloading, setDownloading] = useState(() => new Set())
  const [downloadProgress, setDownloadProgress] = useState(() => new Map())
  // 下载任务面板的数据源（排队 / 下载中 / 取消中），与曲目 key 对齐。
  const [downloadTasks, setDownloadTasks] = useState(() => new Map())
  const downloadingRef = useRef(new Set()) // 正在下载的曲目 key，防同一首并发两路写盘

  const refreshDownloads = useCallback(() => {
    const p = ElectronAPI()?.listDownloads?.()
    if (!p) {
      setDownloadsLoading(false)
      return Promise.resolve([])
    }
    setDownloadsLoading(true)
    return Promise.resolve(p)
      .then((list) => {
        const arr = Array.isArray(list) ? list : []
        setDownloads(arr)
        return arr
      })
      .catch(() => [])
      .finally(() => setDownloadsLoading(false))
  }, [])

  // 主进程边下边推进度；有 Content-Length 时显示百分比，无长度时先显示“下载中”。
  useEffect(() => {
    const api = ElectronAPI()
    const off = api?.onDownloadProgress?.((p) => {
      const id = String(p?.id || '')
      if (!id) return
      const received = Math.max(0, Number(p?.received) || 0)
      const total = Math.max(0, Number(p?.total) || 0)
      const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0
      setDownloadProgress((cur) => {
        if (cur.get(id) === pct) return cur
        const next = new Map(cur)
        next.set(id, pct)
        return next
      })
      const state = p?.state === 'queued' || p?.state === 'done' ? p.state : 'active'
      setDownloadTasks((cur) => {
        const prev = cur.get(id)
        if (!prev) return cur
        const next = new Map(cur)
        next.set(id, { ...prev, progress: pct, state })
        return next
      })
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [])

  const downloadTrack = useCallback(
    async (track) => {
      if (!track || track.source === 'local') return
      // 本地曲库还没读完时下载，nextLib 会基于不完整列表落盘
      // 与导入/删除共用同一条“加载完成前不写盘”的规则。
      if (!localLibraryLoadedRef.current) {
        setToast({ text: '本地曲库正在加载，请稍后再下载' })
        return
      }
      const key = track.key || track.mid || track.title
      if (downloadingRef.current.has(key)) {
        setToast({ text: '这首正在下载中' })
        return
      }
      downloadingRef.current.add(key)
      const api = ElectronAPI()
      if (!api?.downloadTrack) {
        downloadingRef.current.delete(key)
        setPlayErr('当前环境不支持下载')
        return
      }
      setDownloading((cur) => new Set(cur).add(key))
      setDownloadProgress((cur) => new Map(cur).set(key, 0))
      setDownloadTasks((cur) =>
        new Map(cur).set(key, {
          id: key,
          title: track.title || track.name || '下载任务',
          artist: track.artist || '',
          progress: 0,
          state: 'queued',
        }),
      )
      try {
        const res = await api.downloadTrack(track, audioQuality?.[track.source])
        if (res?.cancelled) {
          setToast({ text: '已取消下载' })
          return
        }
        if (!res?.ok) throw new Error(res?.msg || '下载失败')
        // 使用主进程返回的真实文件名与扩展名（QQ / 汽水多为 m4a），避免硬编码 .mp3。
        // 保留在线曲目的标题/歌手/封面元数据。
        const local = {
          key: 'local:' + res.path,
          source: 'local',
          path: res.path,
          title: track.title || res.name,
          artist: track.artist || '未知歌手',
          image: track.image,
          duration: track.duration,
        }
        // 落库并持久化，供"本地曲库"页重启后仍在
        // 不在 updater 里写盘：先算好最新整库，再交给唯一入口 persistLocalLibrary
        const libNow = localLibraryRef.current
        const nextLib = libNow.some((t) => t.key === local.key) ? libNow : [local, ...libNow]
        persistLocalLibrary(nextLib)
        // 只入队、不自动播放——下载不应打断用户正在听的歌
        const existing = new Set(playlistRef.current.map((t) => baseKey(t.key)))
        if (!existing.has(baseKey(local.key))) {
          const next = [...playlistRef.current, local]
          setPlaybackPlaylist(next)
          // 队列内容变了，随机袋下标必须失效，否则下一首可能指到旧位置
          shuffleBagRef.current.key = ''
          shuffleBagRef.current.order = []
          shuffleBagRef.current.pos = -1
        }
        // 明确告知保存位置并提供打开入口，避免点完菜单后没有任何反馈。
        // 汽水当前可能只拿到试听文件，明确标注“试听片段”，不把它说成完整下载。
        setToast({
          text: (res.preview ? '已下载试听片段：' : '已下载：') + res.name,
          action: { label: '打开所在文件夹', onClick: () => ElectronAPI()?.revealInFolder?.(res.path) },
        })
        await refreshDownloads()
      } catch (e) {
        setPlayErr('下载失败：' + (e.message || e))
      } finally {
        downloadingRef.current.delete(key)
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
      shuffleBagRef,
      setToast,
      setPlayErr,
    ],
  )

  // 取消排队中/下载中的任务。主进程会 abort 请求并清掉 .part，这里先把按钮切成“取消中”，等 download-track 的返回把它从任务表移除。
  const cancelDownload = useCallback(
    async (id) => {
      const taskId = String(id || '')
      if (!taskId) return
      const api = ElectronAPI()
      if (!api?.cancelDownload) {
        setToast({ text: '当前环境不支持取消下载' })
        return
      }
      setDownloadTasks((cur) => {
        const prev = cur.get(taskId)
        if (!prev || prev.state === 'cancelling') return cur
        const next = new Map(cur)
        next.set(taskId, { ...prev, state: 'cancelling' })
        return next
      })
      try {
        const res = await api.cancelDownload(taskId)
        if (!res?.ok) setToast({ text: res?.msg || '取消失败，任务可能已经结束' })
      } catch (e) {
        setToast({ text: '取消失败：' + (e?.message || e) })
      }
    },
    [setToast],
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
  }
}
