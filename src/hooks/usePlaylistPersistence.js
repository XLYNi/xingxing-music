/*
 * 歌单读写盘
 *
 * 负责启动读盘、合并启动期编辑、防抖写盘与失败退避重试。
 * 纯校验与默认歌单补齐在 lib/playlists.js；用户增删改留在 usePlaylists。
 *
 * 关键行为：
 * - 歌单文件损坏时阻止覆盖写盘；
 * - 读盘完成前的新建或改名先挂起，读盘后按 id 与磁盘列表合并；
 * - persistPlaylists 支持函数式更新，同一 tick 连续编辑不会基于旧快照。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { errorText } from '../lib/errorText.js'
import {
  DEFAULT_PLAYLIST_ID,
  DEFAULT_PLAYLIST_NAME,
  isPlaylistShape,
  isTrackShape,
  mergeDefaultPlaylist,
  withDefaultPlaylist,
} from '../lib/playlists.js'

/** @typedef {import('../types/models').Playlist} Playlist */
/** @typedef {import('../types/electronApi').PlaylistLoadResult} PlaylistLoadResult */

/** @param {{ setToast?: (toast: { text: string }) => void }} args */
export default function usePlaylistPersistence({ setToast }) {
  const [myPlaylists, setMyPlaylists] = useState(() => withDefaultPlaylist([]))
  /** @type {import('react').MutableRefObject<Playlist[]>} */
  const myPlaylistsRef = useRef(myPlaylists)
  const playlistsLoadedRef = useRef(false)
  const playlistsLoadFailedRef = useRef(false)
  // 加载完成前用户已经新建/改名的歌单：先挂起，读盘后与磁盘列表按 id 合并再写回，避免“慢 IPC 回来把刚建的歌单冲掉”，也避免拿空列表覆盖旧歌单。
  const playlistsPendingRef = useRef(/** @type {Playlist[] | null} */ (null))
  // 连续红心/加歌/改名不要一次编辑写一次整份 JSON；合并到 250ms 后写一次。
  const saveTimerRef = useRef(0)
  const pendingSaveRef = useRef(/** @type {Playlist[] | null} */ (null))
  const lastSentRef = useRef(/** @type {Playlist[] | null} */ (null))
  // 写盘失败后的指数退避重试：失败内容不能只靠“下一次编辑”才重试，
  // 否则用户不再编辑时，退出应用就丢。
  const saveRetryRef = useRef({ timer: 0, attempt: 0 })
  const flushSaveRef = useRef(/** @type {((sync?: boolean) => void) | null} */ (null))

  useEffect(() => {
    const api = ElectronAPI()
    if (!api?.loadPlaylists) {
      playlistsLoadedRef.current = true
      return
    }
    let cancelled = false
    void api
      .loadPlaylists()
      .then(
        /** @param {Playlist[] | PlaylistLoadResult} res */
        (res) => {
          if (cancelled) return
          // 主进程返回 { ok, data, msg }；兼容旧数组返回
          const data = Array.isArray(res) ? res : res?.data
          const loadFailed = !Array.isArray(res) && res?.ok === false
          let pendingSave = null
          if (loadFailed) {
            // 损坏时主进程会回 ok:false + 备份，绝不能当作空歌单覆盖掉
            playlistsLoadFailedRef.current = true
            setToast?.({ text: res.msg || '歌单文件损坏，已备份原文件' })
            // 损坏也不能让「我的喜欢」消失，内存里保留默认歌单；但禁止写盘。
            const safe = withDefaultPlaylist(myPlaylistsRef.current)
            myPlaylistsRef.current = safe
            setMyPlaylists(safe)
          } else {
            // 磁盘数据一律过默认歌单归一化：缺默认就补一条，有就固定用它的 id/名称/顺序。
            const disk = Array.isArray(data) ? data.filter(isPlaylistShape) : []
            const pending = playlistsPendingRef.current
            let base = disk
            if (pending) {
              const pendingIds = new Set(
                pending.filter((p) => p && p.id !== DEFAULT_PLAYLIST_ID).map((p) => p.id),
              )
              const diskDefault = disk.find((p) => p.id === DEFAULT_PLAYLIST_ID)
              const pendingDefault = pending.find((p) => p.id === DEFAULT_PLAYLIST_ID)
              const mergedDefault = mergeDefaultPlaylist(diskDefault, pendingDefault)
              // 默认歌单必须保留磁盘里的旧收藏；其余 id 才允许由 pending 覆盖或补齐。
              base = [
                mergedDefault,
                ...disk.filter((p) => p.id !== DEFAULT_PLAYLIST_ID && !pendingIds.has(p.id)),
                ...pending.filter((p) => p.id !== DEFAULT_PLAYLIST_ID),
              ]
            }
            const next = withDefaultPlaylist(base)
            myPlaylistsRef.current = next
            setMyPlaylists(next)
            playlistsPendingRef.current = null
            const hasCanonicalDefault =
              Array.isArray(data) &&
              data.some(
                (p) =>
                  p &&
                  p.id === DEFAULT_PLAYLIST_ID &&
                  p.name === DEFAULT_PLAYLIST_NAME &&
                  Array.isArray(p.tracks) &&
                  p.tracks.every(isTrackShape),
              )
            // 空文件/旧数据/刚补上的默认歌单都落一次盘，保证重启后仍只有一个固定默认项。
            if (pending || !hasCanonicalDefault) pendingSave = next
          }
          playlistsLoadedRef.current = true
          if (pendingSave && !playlistsLoadFailedRef.current) {
            Promise.resolve(ElectronAPI()?.savePlaylists?.(pendingSave))
              .then((r) => {
                if (r && r.ok === false) setToast?.({ text: r.msg || '歌单保存失败' })
              })
              .catch(() => setToast?.({ text: '歌单保存失败，请检查磁盘权限' }))
          }
        },
      )
      .catch((/** @type {unknown} */ e) => {
        // IPC 直接 reject 时同样要进入“不可保存”状态，不能只把 loaded 置 true
        // 让下一次空列表把磁盘上的歌单覆盖掉。
        if (cancelled) return
        playlistsLoadFailedRef.current = true
        playlistsLoadedRef.current = true
        setToast?.({ text: '歌单读取失败，已阻止覆盖写盘：' + errorText(e) })
      })
    return () => {
      cancelled = true
    }
  }, [setToast])

  /** @type {(value: Playlist[], sync?: boolean) => Promise<boolean>} */
  const writePlaylists = useCallback(
    (value, sync = false) => {
      const api = ElectronAPI()
      const call = sync && api?.savePlaylistsNow ? api.savePlaylistsNow(value) : api?.savePlaylists?.(value)
      return Promise.resolve(call)
        .then((r) => {
          if (r && r.ok === false) {
            setToast?.({ text: r.msg || '歌单保存失败' })
            return false
          }
          return true
        })
        .catch(() => {
          setToast?.({ text: '歌单保存失败，请检查磁盘权限' })
          return false
        })
    },
    [setToast],
  )

  /** @type {(sync?: boolean) => void} */
  const flushSave = useCallback(
    (sync = false) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = 0
      }
      const value = pendingSaveRef.current
      if (!value || value === lastSentRef.current) return
      pendingSaveRef.current = null
      lastSentRef.current = value
      // 写失败时清掉 lastSent，保留待写内容并安排退避重试。
      void writePlaylists(value, sync)
        .then((ok) => {
          if (ok) {
            saveRetryRef.current.attempt = 0
            if (saveRetryRef.current.timer) {
              clearTimeout(saveRetryRef.current.timer)
              saveRetryRef.current.timer = 0
            }
            return
          }
          lastSentRef.current = null
          if (!pendingSaveRef.current) pendingSaveRef.current = value
          if (saveRetryRef.current.timer) return
          const attempt = (saveRetryRef.current.attempt || 0) + 1
          saveRetryRef.current.attempt = attempt
          const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5))
          saveRetryRef.current.timer = setTimeout(() => {
            saveRetryRef.current.timer = 0
            flushSaveRef.current?.()
          }, delay)
        })
        .catch(
          /** @param {unknown} err */
          (err) => {
            // writePlaylists 自身已把失败转成 false；这里只兜住 then 回调里的意外异常，
            // 保留待写内容并让下一次 flush 继续重试。
            lastSentRef.current = null
            if (!pendingSaveRef.current) pendingSaveRef.current = value
            console.warn('[playlists] 保存回调异常:', err)
          },
        )
    },
    [writePlaylists],
  )

  useEffect(() => {
    flushSaveRef.current = flushSave
  }, [flushSave])

  useEffect(
    () => () => {
      if (saveRetryRef.current.timer) clearTimeout(saveRetryRef.current.timer)
      saveRetryRef.current.timer = 0
    },
    [],
  )

  /** @type {(nextOrFn: Playlist[] | ((prev: Playlist[]) => Playlist[])) => void} */
  const persistPlaylists = useCallback(
    (nextOrFn) => {
      // 支持函数式更新：同一 tick 连续两次增删改也不会基于过期快照互相覆盖。
      // 最新值另存一份 ref（同步写），避免"在 setState updater 里写盘"这种副作用。
      const value = withDefaultPlaylist(
        typeof nextOrFn === 'function' ? nextOrFn(myPlaylistsRef.current) : nextOrFn,
      )
      myPlaylistsRef.current = value
      setMyPlaylists(value)
      if (!playlistsLoadedRef.current) {
        // 读盘尚未返回：先挂起，等 load 与磁盘列表合并后再落盘，避免慢 IPC 冲掉新建歌单
        playlistsPendingRef.current = value
        return
      }
      if (playlistsLoadFailedRef.current) {
        setToast?.({ text: '歌单文件损坏，已阻止覆盖写盘；请从备份恢复后重启应用' })
        return
      }
      pendingSaveRef.current = value
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = 0
        flushSave()
      }, 250)
    },
    [setToast, flushSave],
  )

  // 退出前必须把防抖窗口里的最后一份歌单写掉；beforeunload 里异步 invoke 不可靠，所以只在这一条路径保留同步写。切后台/组件卸载走异步，避免每次隐藏窗口都
  // sendSync 阻塞主进程。
  useEffect(() => {
    const flushSync = () => flushSave(true)
    const flushAsync = () => flushSave(false)
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushAsync()
    }
    window.addEventListener('beforeunload', flushSync)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('beforeunload', flushSync)
      document.removeEventListener('visibilitychange', onHide)
      flushAsync()
    }
  }, [flushSave])
  return { myPlaylists, myPlaylistsRef, persistPlaylists }
}
