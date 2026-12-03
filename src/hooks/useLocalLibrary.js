/*
 * 本地曲库持久化：早期 localStorage 缓存与主进程 JSON 的唯一读写入口。
 * App 只负责曲库业务，加载、迁移与损坏保护集中在这里。
 *
 * 关键行为：
 * - 挂载后异步读取主进程 JSON，读盘完成前不写盘；
 * - 读盘失败或文件损坏时阻止覆盖，避免把唯一一份曲库清零；
 * - 首次启动把旧 localStorage 缓存迁移到主进程 JSON；
 * - 所有写入都走 persistLocalLibrary，state 与 ref 同步更新。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { toLocalTrack } from '../lib/trackParse.js'
import { errorText } from '../lib/errorText.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/settings').ToastMessage} ToastMessage */
/** @typedef {{ ok?: boolean, data?: Track[] | null, msg?: string }} LibraryLoadResult */
/** @typedef {{ files?: import('../types/electronApi').LocalAudioFile[], removed?: string[] }} LibraryWatchPayload */

const STORAGE_KEY = 'xx-local-library'
/** @param {unknown} t @returns {t is Track} */
const isUsableLocalTrack = (t) => {
  const v = /** @type {{ source?: unknown, path?: unknown }} */ (t || {})
  return !!t && v.source === 'local' && !!v.path
}

/** @param {Track | null} t @returns {t is Track} */
const hasTrackKey = (t) => !!t && !!t.key

/**
 * @param {unknown} value
 * @returns {Track[]}
 */
function normalizeLibrary(value) {
  return Array.isArray(value) ? value.filter(isUsableLocalTrack) : []
}

function readCachedLibrary() {
  try {
    return normalizeLibrary(JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'))
  } catch {
    return []
  }
}

/** @param {{ setToast?: (toast: ToastMessage) => void }} args */
export default function useLocalLibrary({ setToast }) {
  const [localLibrary, setLocalLibrary] = useState(readCachedLibrary)
  const [libraryReady, setLibraryReady] = useState(false)
  const localLibraryRef = useRef(localLibrary)
  const localLibraryLoadedRef = useRef(false)
  const localLibraryDirtyRef = useRef(false)
  const localLibraryLoadFailedRef = useRef(false)

  const persistLocalLibrary = useCallback(
    (/** @type {Track[]} */ next) => {
      const list = Array.isArray(next) ? next : []
      const api = ElectronAPI()
      // 读盘完成前任何写都会用内存里的空/旧列表覆盖磁盘
      // 这里在唯一写入口兜底，导入、删除、去重都走同一条规则。
      if (api?.loadLocalLibrary && !localLibraryLoadedRef.current) {
        setToast?.({ text: '本地曲库正在加载，请稍后再操作' })
        return false
      }
      // 读盘失败时进入只读：必须在改内存之前拦截，否则界面显示“已导入/已删除”，
      // 磁盘却没变，重启就丢。
      if (localLibraryLoadFailedRef.current) {
        setToast?.({ text: '本地曲库文件损坏，已阻止修改；请从备份恢复后重启应用' })
        return false
      }
      localLibraryRef.current = list
      localLibraryDirtyRef.current = true
      setLocalLibrary(list)
      if (api?.saveLocalLibrary) {
        // 主进程返回 {ok,msg}；写失败必须提示，不能界面显示已导入、重启全丢。
        Promise.resolve(api.saveLocalLibrary(list))
          .then((r) => {
            if (r && r.ok === false) setToast?.({ text: r.msg || '本地曲库保存失败' })
            // 只有磁盘里就是当前这份列表时才清脏标记，避免覆盖并发的新修改。
            else if (localLibraryRef.current === list) localLibraryDirtyRef.current = false
          })
          .catch((e) => setToast?.({ text: '本地曲库保存失败：' + errorText(e) }))
        return true
      }
      // 浏览器预览/旧环境兜底：仍写 localStorage，但明确告知配额风险
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
        localLibraryDirtyRef.current = false
      } catch (_) {
        setToast?.({ text: '本地曲库过大，浏览器存储已满，重启后可能丢失部分记录' })
      }
      return true
    },
    [setToast],
  )

  useEffect(() => {
    const api = ElectronAPI()
    if (!api?.loadLocalLibrary) {
      localLibraryLoadedRef.current = true
      setLibraryReady(true)
      return
    }
    let cancelled = false
    api
      .loadLocalLibrary()
      .then((/** @type {LibraryLoadResult} */ res) => {
        if (cancelled) return
        if (res?.ok && Array.isArray(res.data)) {
          // 加载完成前用户已经导入/删除：以用户刚才的操作为准，不用旧磁盘快照覆盖。
          if (!localLibraryDirtyRef.current) {
            const list = res.data.filter(isUsableLocalTrack)
            localLibraryRef.current = list
            setLocalLibrary(list)
            try {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
            } catch (_) {}
          }
        } else if (res?.ok && res.data === null) {
          // 首次迁移：磁盘还没有文件，把旧 localStorage 缓存写过去。
          if (localLibraryRef.current.length && api.saveLocalLibrary) {
            Promise.resolve(api.saveLocalLibrary(localLibraryRef.current))
              .then((r) => {
                if (r && r.ok === false) setToast?.({ text: r.msg || '本地曲库迁移失败' })
              })
              .catch(() => setToast?.({ text: '本地曲库迁移失败，请检查磁盘权限' }))
          }
        } else if (res?.ok === false) {
          localLibraryLoadFailedRef.current = true
          setToast?.({ text: res.msg || '本地曲库读取失败，已阻止覆盖写盘' })
        }
        localLibraryLoadedRef.current = true
        setLibraryReady(true)
      })
      .catch((/** @type {unknown} */ e) => {
        if (cancelled) return
        localLibraryLoadFailedRef.current = true
        localLibraryLoadedRef.current = true
        setLibraryReady(true)
        setToast?.({
          text: '本地曲库读取失败，已阻止覆盖写盘：' + errorText(e),
        })
      })
    return () => {
      cancelled = true
    }
  }, [setToast])

  // 监听目录：主进程解析好新增/变更文件后推过来，这里只做“按 key 合并 + 持久化”，不自动开播，也不改已有曲目的顺序。删除磁盘文件不会移除曲库记录。
  useEffect(() => {
    const api = ElectronAPI()
    if (!api?.onLibraryWatchFiles) return undefined
    let alive = true
    const unsubFiles = api.onLibraryWatchFiles((/** @type {LibraryWatchPayload} */ payload) => {
      if (!alive || !localLibraryLoadedRef.current) return
      const files = Array.isArray(payload?.files) ? payload.files : []
      const removed = Array.isArray(payload?.removed) ? payload.removed.filter(Boolean) : []
      if (!files.length && !removed.length) return
      const tracks = files.map(toLocalTrack).filter(hasTrackKey)
      const merged = new Map(localLibraryRef.current.map((t) => /** @type {[string, Track]} */ ([t.key, t])))
      let added = 0
      for (const track of tracks) {
        const old = merged.get(track.key)
        if (!old || old.title !== track.title || old.artist !== track.artist || old.album !== track.album) {
          added += 1
        }
        merged.set(track.key, { ...(old || {}), ...track })
      }
      // 磁盘对账：主进程完整扫描后报告已不存在的路径，按 local:<path> 移除，
      // 文件改名/移动不会再留下旧记录。
      let removedCount = 0
      for (const p of removed) {
        if (merged.delete('local:' + p)) removedCount += 1
      }
      if (!added && !removedCount) return
      const saved = persistLocalLibrary([...merged.values()])
      if (saved === false) return
      if (added || removedCount) {
        const parts = []
        if (added) parts.push(`并入 ${added} 首`)
        if (removedCount) parts.push(`移除 ${removedCount} 首失效记录`)
        setToast?.({ text: `监听目录已${parts.join('，')}` })
      }
    })
    const unsubStatus = api.onLibraryWatchStatus?.((/** @type {{ error?: string } | null} */ info) => {
      if (!alive || !info?.error) return
      setToast?.({ text: info.error })
    })
    // 先订阅再让主进程全量扫一次：窗口后启动时不会丢掉第一批文件。
    // 首次同步必须等曲库读盘完成，不能用固定 1.2s 定时器赌加载时间；
    // 由下方 libraryReady 触发的 effect 补发扫描。
    return () => {
      alive = false
      try {
        unsubFiles?.()
        unsubStatus?.()
      } catch (_) {}
    }
  }, [persistLocalLibrary, setToast])

  // 曲库读盘完成后补一次全量扫描：订阅早于加载建立，加载期间的变化也由这次扫描兜住。
  useEffect(() => {
    if (!libraryReady) return
    Promise.resolve(ElectronAPI()?.retryLibraryWatch?.(true)).catch(() => {})
  }, [libraryReady])

  // 兜底同步：若将来有人绕过 persistLocalLibrary 直接 setLocalLibrary，ref 也不会落后
  useEffect(() => {
    localLibraryRef.current = localLibrary
  }, [localLibrary])

  return { localLibrary, localLibraryRef, localLibraryLoadedRef, persistLocalLibrary }
}
