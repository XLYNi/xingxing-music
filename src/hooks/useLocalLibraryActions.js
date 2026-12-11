import { useCallback, useEffect, useRef } from 'react'
import { ElectronAPI, baseKey } from '../lib/trackUtils.js'
import { hasFiles } from '../lib/dragTypes.js'
import { resetShuffleBag } from '../lib/shuffleBag.js'
import { resolveLibraryTrack } from '../lib/libraryTarget.js'
import { dedupeLibrarySnapshot } from '../lib/libraryDedupe.js'
import { toLocalTrack } from '../lib/trackParse.js'
import { useConfirm } from '../ui/ConfirmDialog.jsx'
import { errorText } from '../lib/errorText.js'

/** @template T @typedef {import('react').MutableRefObject<T>} MutableRef */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/settings').ToastMessage} ToastMessage */
/** @typedef {{ list: Track[], id?: string, ctxId?: string, bagKey?: string, random?: boolean }} PlayContext */
/** @typedef {{ key: string, order: number[], pos: number, signature: string, history: number[] }} ShuffleBag */
/** @typedef {{ done?: boolean, count?: number, parsing?: boolean, parsed?: number, total?: number }} ScanProgress */
/** @param {Track | null} t @returns {t is Track} */
const hasTrackKey = (t) => !!t && !!t.key
/**
 * @typedef {{
 *   localLibrary: Track[],
 *   localLibraryRef: MutableRef<Track[]>,
 *   localLibraryLoadedRef: MutableRef<boolean>,
 *   persistLocalLibrary: (tracks: Track[]) => boolean | void,
 *   importBusyRef: MutableRef<boolean>,
 *   setToast: import('react').Dispatch<import('react').SetStateAction<ToastMessage | null>>,
 *   addAndPlay: (tracks: Track[]) => void,
 *   contextListsRef: MutableRef<Record<string, Track[]>>,
 *   playContextRef: MutableRef<PlayContext | null>,
 *   playlistRef: MutableRef<Track[]>,
 *   currentIndexRef: MutableRef<number>,
 *   shuffleBagRef: MutableRef<ShuffleBag | null>,
 *   setPlaylist: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setCurrentIndex: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   resetCurrentAfterRemoval: () => void,
 * }} LocalLibraryActionsArgs
 */

/** @param {LocalLibraryActionsArgs} args */
export default function useLocalLibraryActions({
  localLibrary,
  localLibraryRef,
  localLibraryLoadedRef,
  persistLocalLibrary,
  importBusyRef,
  setToast,
  addAndPlay,
  contextListsRef,
  playContextRef,
  playlistRef,
  currentIndexRef,
  shuffleBagRef,
  setPlaylist,
  setCurrentIndex,
  resetCurrentAfterRemoval,
}) {
  const confirm = useConfirm()
  // 解析出来的文件 → 落库 + 建播放上下文。文件选择器和资源管理器拖入共用这一份，
  // 免得"拖进来"和"点按钮选"对标签/去重/持久化的处理慢慢分叉。
  /** @type {(files: import('../types/electronApi').LocalAudioFile[], options?: { play?: boolean }) => void} */
  const ingestFiles = (files, options = {}) => {
    const tracks = /** @type {Track[]} */ (files.map(toLocalTrack).filter(hasTrackKey))
    if (!tracks.length) return
    // 导入即落库持久化，重启后本地曲库仍然保留。
    // 合并后的整库供切歌上下文引用（此前只含本次导入批次，下一首只在那批里打转）
    // 同一路径再次导入时用新标签覆盖旧记录（老库里的文件名标题也能借此升级成 ID3 标签），不改变已有顺序，也不把重复 key 塞进整库。
    const merged = new Map(
      localLibraryRef.current.map((/** @type {Track} */ t) => /** @type {[string, Track]} */ ([t.key, t])),
    )
    for (const track of tracks) {
      merged.set(track.key, { ...(merged.get(track.key) || {}), ...track })
    }
    const wholeLib = [...merged.values()]
    // 统一走 persistLocalLibrary：state 与 localStorage 只有一处写入口
    // 读盘失败/尚未加载时 persist 会拒绝；此时不能继续建播放上下文或开播。
    if (persistLocalLibrary(wholeLib) === false) return
    // 导入默认只入库，不打断当前播放。需要“导入并播放”的调用方显式传
    // { play: true }，避免用户只想整理曲库时被迫切歌。
    if (options?.play) addAndPlay(tracks)
    // 导入后切歌限定在整库内，用 ctxId 指向 contextListsRef（id 是死字段）
    contextListsRef.current.local = wholeLib
    playContextRef.current = { list: wholeLib, ctxId: 'local', id: '', random: false, bagKey: '' }
  }
  /** @type {(folder: boolean, options?: { play?: boolean }) => Promise<void>} */
  const importTracks = async (folder, options = {}) => {
    if (importBusyRef.current) return
    // 曲库 JSON 是异步加载的：加载完成前导入会拿空库覆盖磁盘上的旧曲库。
    if (!localLibraryLoadedRef.current) {
      setToast({ text: '本地曲库正在加载，请稍后再导入' })
      return
    }
    importBusyRef.current = true
    let unsub = null
    try {
      const api = ElectronAPI()
      unsub =
        api?.onAudioScanProgress?.((/** @type {ScanProgress | null} */ info) => {
          if (!info) return
          const text = info.done
            ? `扫描完成，找到 ${info.count} 首`
            : info.parsing
              ? `正在读取标签… ${info.parsed || 0}/${info.total || info.count || 0}`
              : `正在扫描…已找到 ${info.count} 首`
          setToast({ text })
        }) || null
      const picked = folder ? await api?.openAudioFolder?.() : await api?.openAudioFiles?.()
      const files = Array.isArray(picked) ? picked : picked?.files || []
      /** @type {string[]} */
      const notices = []
      if (!Array.isArray(picked) && picked?.truncated) {
        notices.push(
          picked.reason === 'deadline'
            ? '扫描超时，已导入已找到的曲目'
            : picked.reason === 'depth'
              ? '文件夹层级过深，已导入已找到的曲目'
              : '文件夹曲目过多，已只导入前 20000 首',
        )
      }
      if (!Array.isArray(picked) && picked?.metadataTruncated)
        notices.push('部分歌曲标签读取超时，已先用文件名导入')
      if (notices.length) setToast({ text: notices.join('；') })
      if (files.length) ingestFiles(files, options)
    } catch (err) {
      setToast({ text: '导入失败：' + errorText(err) })
    } finally {
      try {
        unsub?.()
      } catch (_) {}
      importBusyRef.current = false
    }
  }

  // 资源管理器直接拖文件进窗口：路径由 preload 换出来，标签解析仍走主进程，
  // 落库复用 ingestFiles，所以和"点按钮选文件"是同一条链路。
  /** @type {(paths: string[]) => Promise<void>} */
  const importPaths = async (paths) => {
    if (importBusyRef.current || !Array.isArray(paths) || !paths.length) return
    if (!localLibraryLoadedRef.current) {
      setToast({ text: '本地曲库正在加载，请稍后再导入' })
      return
    }
    importBusyRef.current = true
    let unsub = null
    try {
      const api = ElectronAPI()
      unsub =
        api?.onAudioScanProgress?.((/** @type {ScanProgress | null} */ info) => {
          if (!info) return
          const text = info.done
            ? `导入完成，找到 ${info.count} 首`
            : `正在读取标签… ${info.parsed || 0}/${info.total || info.count || 0}`
          setToast({ text })
        }) || null
      const picked = await api?.parseAudioPaths?.(paths)
      const files = Array.isArray(picked) ? picked : []
      if (!files.length) {
        setToast({ text: '没有可导入的音频文件' })
        return
      }
      ingestFiles(files)
    } catch (err) {
      setToast({ text: '导入失败：' + errorText(err) })
    } finally {
      try {
        unsub?.()
      } catch (_) {}
      importBusyRef.current = false
    }
  }

  // 拖拽进窗口时的默认行为是"用浏览器打开这个文件"（整个应用被替换成文件内容）。
  // 这里统一接管：拖的是文件就吃掉事件，按音频扩展名导入；拖的是自家曲目则放行给列表落点。
  const importPathsRef = useRef(importPaths)
  useEffect(() => {
    importPathsRef.current = importPaths
  })
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    /** @param {DragEvent} e */
    const onDragOver = (e) => {
      if (!hasFiles(e.dataTransfer)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    /** @param {DragEvent} e */
    const onDrop = (e) => {
      if (!hasFiles(e.dataTransfer)) return
      e.preventDefault()
      const list = [...(e.dataTransfer?.files || [])]
      const api = ElectronAPI()
      const paths = list
        .map((file) => {
          try {
            return api?.pathOfFile?.(file) || ''
          } catch {
            return ''
          }
        })
        .filter(Boolean)
      if (!paths.length) {
        setToast({ text: '读不到拖入文件的路径，请改用「导入本地音乐」' })
        return
      }
      importPathsRef.current(paths).catch(() => {})
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [setToast])

  // 批量删除本地曲库记录：一次落库、一次过滤队列。
  // DownloadsPage 一次删多个文件时必须走这里；循环调用单条删除会在同一个
  // 闭包里反复读旧 state，第二个下标开始就可能删错。
  /** @type {(targets: unknown[]) => number} */
  const removeLocalTracksByKeys = useCallback(
    (targets) => {
      const wanted = new Set(
        (Array.isArray(targets) ? targets : [])
          .map((t) => String(t || ''))
          .filter((t) => !!t)
          .map((/** @type {string} */ t) => baseKey(t.startsWith('local:') ? t : 'local:' + t)),
      )
      if (!wanted.size) return 0
      const latest = localLibraryRef.current || []
      const removedTracks = latest.filter((/** @type {Track} */ t) => wanted.has(baseKey(t.key)))
      if (!removedTracks.length) return 0
      const next = latest.filter((/** @type {Track} */ t) => !wanted.has(baseKey(t.key)))
      if (persistLocalLibrary(next) === false) return 0
      contextListsRef.current.local = next
      if (playContextRef.current?.ctxId === 'local') {
        playContextRef.current = { ...playContextRef.current, list: next }
      }
      const q = playlistRef.current || []
      const curKey = baseKey(q[currentIndexRef.current]?.key)
      const qnext = q.filter((/** @type {Track} */ t) => !wanted.has(baseKey(t.key)))
      if (qnext.length !== q.length) {
        setPlaylist(qnext)
        resetShuffleBag(shuffleBagRef.current)
        if (curKey && wanted.has(curKey)) resetCurrentAfterRemoval()
        else if (curKey) {
          const at = qnext.findIndex((/** @type {Track} */ t) => baseKey(t.key) === curKey)
          if (at >= 0) setCurrentIndex(at)
        }
      }
      return removedTracks.length
    },
    [
      localLibraryRef,
      persistLocalLibrary,
      contextListsRef,
      playContextRef,
      playlistRef,
      currentIndexRef,
      shuffleBagRef,
      setPlaylist,
      setCurrentIndex,
      resetCurrentAfterRemoval,
    ],
  )

  // 从本地曲库删除单条：同步磁盘、队列与播放上下文；正在播的那首要停掉。
  // target 优先传 track.key（稳定身份）；旧调用方传数字时按全量曲库下标回退。
  /** @type {(target: string | number | Track, skipConfirm?: boolean) => Promise<void>} */
  const removeFromLibrary = useCallback(
    async (target, skipConfirm = false) => {
      const targetKey = typeof target === 'string' || typeof target === 'number' ? target : target.key
      const track =
        resolveLibraryTrack(localLibraryRef.current, targetKey) ||
        resolveLibraryTrack(localLibrary, targetKey)
      if (!track) return
      // 可恢复性：删除本地曲库记录/队列项前先确认（原实现点一下就没）
      if (
        !skipConfirm &&
        !(await confirm({
          title: '从本地曲库移除？',
          message: `「${track.title || track.name || '这首'}」将从曲库和当前队列移除，不会删除磁盘上的文件。`,
          confirmText: '移除',
          danger: true,
        }))
      )
        return
      const key = baseKey(track.key)
      // 确认框是异步的，期间曲库/队列都可能被导入或删除改变。
      // 不能在 await 之后继续用点击时的 index，必须从最新 ref 里按 key 重新定位。
      const latest = localLibraryRef.current
      const latestIndex = latest.findIndex((/** @type {Track} */ t) => baseKey(t.key) === key)
      if (latestIndex < 0) {
        setToast({ text: '曲目已不在曲库中，本次移除已取消' })
        return
      }
      const next = latest.filter((/** @type {Track} */ _t, /** @type {number} */ i) => i !== latestIndex)
      if (persistLocalLibrary(next) === false) return
      contextListsRef.current.local = next
      if (playContextRef.current?.ctxId === 'local' && playContextRef.current.list?.length) {
        playContextRef.current = { ...playContextRef.current, list: next }
      }
      // 队列中同源同 key 的条目一并移除，而不是只删除第一处重复。
      const q = playlistRef.current
      const sameCurrent = currentIndexRef.current >= 0 && baseKey(q[currentIndexRef.current]?.key) === key
      const removedBefore = q
        .slice(0, Math.max(0, currentIndexRef.current))
        .filter((/** @type {Track} */ t) => baseKey(t.key) === key).length
      const qnext = q.filter((/** @type {Track} */ t) => baseKey(t.key) !== key)
      if (qnext.length !== q.length) {
        setPlaylist(qnext)
        // 队列内容已变，旧随机袋下标必须失效
        resetShuffleBag(shuffleBagRef.current)
        if (sameCurrent) {
          // 与队列两条入口共用同一份收尾（作废令牌、收回缓冲、索引归 -1、进度归零）
          resetCurrentAfterRemoval()
        } else if (currentIndexRef.current >= 0 && removedBefore > 0) {
          setCurrentIndex(currentIndexRef.current - removedBefore)
        }
      }
    },
    [
      localLibrary,
      localLibraryRef,
      persistLocalLibrary,
      setToast,
      resetCurrentAfterRemoval,
      contextListsRef,
      playContextRef,
      playlistRef,
      currentIndexRef,
      shuffleBagRef,
      setPlaylist,
      setCurrentIndex,
      confirm,
    ],
  )

  // 本地曲库去重：曲库与队列都按 baseKey 保留首次出现，当前播放下标跟着重映射，本地播放上下文同步换到去重后的列表，避免下一首又跳回重复项。
  /** @type {() => void} */
  const dedupeLibrary = useCallback(() => {
    const q = playlistRef.current || []
    const result = dedupeLibrarySnapshot(localLibrary, q, currentIndexRef.current)
    if (!result.libraryRemoved && !result.queueRemoved) {
      setToast({ text: '没有重复歌曲' })
      return
    }
    if (result.libraryRemoved) {
      if (persistLocalLibrary(result.library) === false) return
      contextListsRef.current.local = result.library
      if (playContextRef.current?.ctxId === 'local') {
        playContextRef.current = { ...playContextRef.current, list: result.library }
      }
    }
    if (result.queueRemoved) {
      setPlaylist(result.queue)
      resetShuffleBag(shuffleBagRef.current)
      if (result.currentIndex >= 0 && result.currentIndex !== currentIndexRef.current) {
        setCurrentIndex(result.currentIndex)
      }
    }
    const parts = /** @type {string[]} */ ([])
    if (result.libraryRemoved) parts.push(`曲库 ${result.libraryRemoved} 首`)
    if (result.queueRemoved) parts.push(`队列 ${result.queueRemoved} 首`)
    setToast({ text: `已去除重复：${parts.join('，')}` })
  }, [
    localLibrary,
    persistLocalLibrary,
    setToast,
    contextListsRef,
    playContextRef,
    playlistRef,
    currentIndexRef,
    shuffleBagRef,
    setPlaylist,
    setCurrentIndex,
  ])

  return { importTracks, importPaths, removeFromLibrary, removeLocalTracksByKeys, dedupeLibrary }
}
