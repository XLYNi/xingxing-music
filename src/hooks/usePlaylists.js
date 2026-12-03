/*
 * 自建歌单状态、持久化与增删改，储存边界与本地曲库同级。
 * App 只消费 myPlaylists 与稳定动作，读盘合并细节集中在这里。
 *
 * 关键行为：
 * - 歌单文件损坏时阻止覆盖写盘；
 * - 读盘完成前的新建或改名先挂起，读盘后按 id 与磁盘列表合并；
 * - persistPlaylists 支持函数式更新，同一 tick 连续编辑不会基于旧快照。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ElectronAPI, baseKey } from '../lib/trackUtils.js'
import { useConfirm } from '../ui/ConfirmDialog.jsx'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').Playlist} Playlist */
/** @typedef {import('../types/electronApi').PlaylistLoadResult} PlaylistLoadResult */

/** @param {unknown} p @returns {p is Playlist} */
const isPlaylistShape = (p) =>
  !!p &&
  typeof p === 'object' &&
  'id' in p &&
  typeof p.id === 'string' &&
  !!p.id &&
  'tracks' in p &&
  Array.isArray(p.tracks)
/** @param {unknown} t @returns {t is Track} */
const isTrackShape = (t) => !!t && typeof t === 'object' && 'key' in t && typeof t.key === 'string' && !!t.key

/* 固定默认歌单：侧栏「我的喜欢」永远指向这一份，用户新建的歌单排在它后面。id 不随用户改名变化，收藏/拖拽/播放上下文都按这个 id 走。 */
const DEFAULT_PLAYLIST_ID = 'default-liked'
const DEFAULT_PLAYLIST_NAME = '我的喜欢'
const MAX_PLAYLISTS = 500
const MAX_PLAYLIST_TRACKS = 20000
// 封面以 data URL 存进歌单 JSON；超过 1.5MB 的图会让整份歌单读写变慢，
// 页面侧会先压缩，这里再做一次硬上限兜底。
const MAX_COVER_LENGTH = 1.5 * 1024 * 1024
/** @param {unknown} value @returns {string} */
const cleanCover = (value) => {
  const text = String(value || '')
  if (!text || text.length > MAX_COVER_LENGTH) return ''
  return /^(data:image\/|https?:\/\/)/i.test(text) ? text : ''
}
/** @param {Playlist[] | null | undefined} list @returns {number} */
const totalTrackCount = (list) =>
  (Array.isArray(list) ? list : []).reduce(
    (sum, p) => sum + (Array.isArray(p?.tracks) ? p.tracks.length : 0),
    0,
  )
/** @returns {Playlist} */
const makeDefaultPlaylist = () => ({
  id: DEFAULT_PLAYLIST_ID,
  name: DEFAULT_PLAYLIST_NAME,
  tracks: [],
  createdAt: 0,
  isDefault: true,
})
/** @param {Playlist} p @returns {Playlist} */
const normalizePlaylist = (p) => ({
  ...p,
  isDefault: p.id === DEFAULT_PLAYLIST_ID,
  name: p.id === DEFAULT_PLAYLIST_ID ? DEFAULT_PLAYLIST_NAME : String(p.name || ''),
  cover: cleanCover(p.cover),
  tracks: p.tracks.filter(isTrackShape),
})
/** @param {unknown} p @returns {boolean} */
const isCanonicalPlaylist = (p) =>
  isPlaylistShape(p) &&
  p.tracks.every(isTrackShape) &&
  p.isDefault === (p.id === DEFAULT_PLAYLIST_ID) &&
  p.name === (p.id === DEFAULT_PLAYLIST_ID ? DEFAULT_PLAYLIST_NAME : String(p.name || ''))

/** @param {unknown[] | null | undefined} list @returns {Playlist[]} */
const withDefaultPlaylist = (list) => {
  const source = /** @type {Playlist[]} */ (Array.isArray(list) ? list : [])
  // 常规编辑已经保持默认歌单在首位、字段也都规范，直接复用原数组和曲目引用
  // 只有旧数据/损坏数据才走下面的重建，避免每次红心都把全部歌单与 tracks 复制一遍。
  if (source.length && source[0]?.id === DEFAULT_PLAYLIST_ID && source.every(isCanonicalPlaylist))
    return source

  const normalized = source.filter(isPlaylistShape).map(normalizePlaylist)
  const def = normalized.find((p) => p.id === DEFAULT_PLAYLIST_ID)
  const others = normalized.filter((p) => p.id !== DEFAULT_PLAYLIST_ID)
  return [
    def ? { ...def, name: DEFAULT_PLAYLIST_NAME, isDefault: true } : makeDefaultPlaylist(),
    ...others.map((p) => ({ ...p, isDefault: false })),
  ]
}

/**
 * 启动读盘与用户编辑并发时，默认歌单不能用 pending 的“空/少量曲目”覆盖磁盘收藏。用户在读盘完成前能看到的只有默认空歌单，所以对默认歌单只可能发生“新增/再取消新增”，
 * 不可能真的看到并移除磁盘里的旧曲目；按 baseKey 做并集是安全且不丢数据的合并方式。
 * @param {Playlist | null | undefined} diskDefault
 * @param {Playlist | null | undefined} pendingDefault
 * @returns {Playlist}
 */
const mergeDefaultPlaylist = (diskDefault, pendingDefault) => {
  const disk = diskDefault
    ? {
        ...diskDefault,
        name: DEFAULT_PLAYLIST_NAME,
        isDefault: true,
        tracks: Array.isArray(diskDefault.tracks) ? [...diskDefault.tracks] : [],
      }
    : makeDefaultPlaylist()
  const seen = new Set(disk.tracks.map((t) => baseKey(t.key)))
  const pendingTracks = Array.isArray(pendingDefault?.tracks) ? pendingDefault.tracks : []
  for (const track of pendingTracks) {
    if (!isTrackShape(track)) continue
    const key = baseKey(track.key)
    if (seen.has(key)) continue
    seen.add(key)
    disk.tracks.push(track)
  }
  return disk
}

/** @param {{ setToast?: (toast: { text: string }) => void }} args */
export default function usePlaylists({ setToast }) {
  const confirm = useConfirm()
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
        const err = e instanceof Error ? e : null
        setToast?.({ text: '歌单读取失败，已阻止覆盖写盘：' + (err?.message || String(e)) })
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

  /** @type {(name: string) => Playlist | null} */
  const createPlaylist = useCallback(
    (name) => {
      const clean = String(name || '').trim()
      if (!clean) return null
      if (clean === DEFAULT_PLAYLIST_NAME) {
        setToast?.({ text: '「我的喜欢」是默认歌单，请换一个名字' })
        return null
      }
      if (myPlaylistsRef.current.length >= MAX_PLAYLISTS) {
        setToast?.({ text: `歌单数量已达上限（${MAX_PLAYLISTS}）` })
        return null
      }
      const p = {
        id: 'pl-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        name: clean,
        tracks: [],
        createdAt: Date.now(),
      }
      persistPlaylists((prev) => [...prev, p])
      setToast?.({ text: `已创建歌单「${clean}」` })
      return p
    },
    [persistPlaylists, setToast],
  )

  /** @type {(id: string, name: string) => void} */
  const renamePlaylist = useCallback(
    (id, name) => {
      if (id === DEFAULT_PLAYLIST_ID) {
        setToast?.({ text: '「我的喜欢」是默认歌单，不能改名' })
        return
      }
      const clean = String(name || '').trim()
      if (!clean) return
      persistPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, name: clean } : p)))
    },
    [persistPlaylists, setToast],
  )

  /** @type {(id: string) => void} */
  const deletePlaylist = useCallback(
    (id) => {
      if (id === DEFAULT_PLAYLIST_ID) {
        setToast?.({ text: '「我的喜欢」是默认歌单，不能删除' })
        return
      }
      const p = myPlaylistsRef.current.find((x) => x.id === id)
      persistPlaylists((prev) => prev.filter((x) => x.id !== id))
      if (p) setToast?.({ text: `已删除歌单「${p.name}」` })
    },
    [persistPlaylists, setToast],
  )

  /** @type {(id: string, cover: unknown) => boolean} */
  const setPlaylistCover = useCallback(
    (id, cover) => {
      const pl = myPlaylistsRef.current.find((p) => p.id === id)
      if (!pl) return false
      const value = cleanCover(cover)
      if (String(cover || '').length > MAX_COVER_LENGTH) {
        setToast?.({ text: '封面图片过大，请换一张小于 1.5MB 的图片' })
        return false
      }
      persistPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, cover: value } : p)))
      setToast?.({ text: value ? `已更新「${pl.name}」封面` : `已移除「${pl.name}」封面` })
      return true
    },
    [persistPlaylists, setToast],
  )

  // 从 JSON 导入歌单：名称冲突自动加序号，曲目按 baseKey 去重，封面只接受图片 data URL / https。
  /** @type {(raw: unknown) => Playlist | null} */
  const importPlaylist = useCallback(
    (raw) => {
      if (!raw || typeof raw !== 'object') {
        setToast?.({ text: '歌单文件格式不正确' })
        return null
      }
      const src = /** @type {Record<string, unknown>} */ (raw)
      if (myPlaylistsRef.current.length >= MAX_PLAYLISTS) {
        setToast?.({ text: `歌单数量已达上限（${MAX_PLAYLISTS}）` })
        return null
      }
      let name =
        String(src.name || '导入的歌单')
          .trim()
          .slice(0, 60) || '导入的歌单'
      if (name === DEFAULT_PLAYLIST_NAME) name = '导入的歌单'
      const names = new Set(myPlaylistsRef.current.map((p) => p.name))
      let candidate = name
      for (let n = 2; names.has(candidate); n += 1) candidate = `${name} (${n})`
      const seen = new Set()
      const tracks = (Array.isArray(src.tracks) ? src.tracks : []).filter(
        /** @param {unknown} track */
        (track) => {
          if (!isTrackShape(track)) return false
          const key = baseKey(track.key)
          if (seen.has(key)) return false
          seen.add(key)
          return true
        },
      )
      const p = {
        id: 'pl-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        name: candidate,
        tracks,
        cover: cleanCover(src.cover),
        createdAt: Date.now(),
      }
      if (totalTrackCount(myPlaylistsRef.current) + tracks.length > MAX_PLAYLIST_TRACKS) {
        setToast?.({ text: `歌单曲目总量已达上限（${MAX_PLAYLIST_TRACKS}）` })
        return null
      }
      persistPlaylists((prev) => [...prev, p])
      setToast?.({ text: `已导入「${candidate}」· ${tracks.length} 首` })
      return p
    },
    [persistPlaylists, setToast],
  )

  // 加歌去重：同一 baseKey 只留一份（用列表 key 前缀前的原始 key 判断）
  /** @type {(id: string, tracks: Track[]) => void} */
  const addTracksToPlaylist = useCallback(
    (id, tracks) => {
      if (!id || !tracks?.length) return
      const pl = myPlaylistsRef.current.find((p) => p.id === id)
      if (!pl) return
      const existing = new Set(pl.tracks.map((t) => baseKey(t.key)))
      const fresh = tracks.filter((t) => !existing.has(baseKey(t.key)))
      if (!fresh.length) {
        setToast?.({ text: '这些歌曲已在歌单中' })
        return
      }
      if (totalTrackCount(myPlaylistsRef.current) + fresh.length > MAX_PLAYLIST_TRACKS) {
        setToast?.({ text: `歌单曲目总量已达上限（${MAX_PLAYLIST_TRACKS}）` })
        return
      }
      persistPlaylists((prev) =>
        prev.map((p) => (p.id === id ? { ...p, tracks: [...p.tracks, ...fresh] } : p)),
      )
      setToast?.({ text: `已加入 ${fresh.length} 首到「${pl.name}」` })
    },
    [persistPlaylists, setToast],
  )

  // 播放条红心：在「我的喜欢」里直接切换同一首，不弹确认（与主流播放器一致）。
  // index 版本仍保留给歌单页右键/删除用；这里按 baseKey 找，避免页面前缀不同的同一首对不上。
  /** @type {(id: string, track: Track) => void} */
  const toggleTrackInPlaylist = useCallback(
    (id, track) => {
      if (!id || !track?.key) return
      const pl = myPlaylistsRef.current.find((p) => p.id === id)
      if (!pl) return
      const key = baseKey(track.key)
      const index = pl.tracks.findIndex((t) => baseKey(t.key) === key)
      if (index >= 0) {
        persistPlaylists((prev) =>
          prev.map((p) => (p.id === id ? { ...p, tracks: p.tracks.filter((_, i) => i !== index) } : p)),
        )
        setToast?.({ text: `已从「${pl.name}」移除` })
        return
      }
      if (totalTrackCount(myPlaylistsRef.current) >= MAX_PLAYLIST_TRACKS) {
        setToast?.({ text: `歌单曲目总量已达上限（${MAX_PLAYLIST_TRACKS}）` })
        return
      }
      persistPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, tracks: [...p.tracks, track] } : p)))
      setToast?.({ text: `已加入「${pl.name}」` })
    },
    [persistPlaylists, setToast],
  )

  /** @type {(id: string, target: number | string) => Promise<boolean>} */
  const removeTrackFromPlaylist = useCallback(
    async (id, target) => {
      const pl = myPlaylistsRef.current.find((p) => p.id === id)
      if (!pl) return false
      // 兼容旧的 index 调用，也接受稳定 key；确认框打开前先把身份固定下来。
      const index =
        typeof target === 'number' ? target : pl.tracks.findIndex((t) => baseKey(t.key) === baseKey(target))
      const track = pl?.tracks?.[index]
      if (!pl || !track) return false
      const key = baseKey(track.key)
      if (
        !(await confirm({
          title: '从歌单移除？',
          message: `「${track.title || '这首歌'}」将从歌单「${pl.name}」移除，歌曲本身与本地文件不受影响。`,
          confirmText: '移除',
          danger: true,
        }))
      )
        return false
      // 确认框是异步的，期间列表可能被拖拽/增删；按 key 重新定位，不能沿用旧下标。
      const latest = myPlaylistsRef.current.find((p) => p.id === id)
      if (!latest?.tracks?.some((t) => baseKey(t.key) === key)) {
        setToast?.({ text: '歌曲已不在歌单中，本次移除已取消' })
        return false
      }
      persistPlaylists((prev) =>
        prev.map((p) => (p.id === id ? { ...p, tracks: p.tracks.filter((t) => baseKey(t.key) !== key) } : p)),
      )
      return true
    },
    [persistPlaylists, confirm, setToast],
  )

  // 拖拽排序：把 from 位置的曲目移到 to 位置
  /** @type {(id: string, from: number, to: number) => void} */
  const moveTrackInPlaylist = useCallback(
    (id, from, to) => {
      if (from === to || from < 0 || to < 0) return
      persistPlaylists((prev) =>
        prev.map((p) => {
          if (p.id !== id) return p
          const list = [...p.tracks]
          if (from >= list.length || to >= list.length) return p
          const [item] = list.splice(from, 1)
          list.splice(to, 0, item)
          return { ...p, tracks: list }
        }),
      )
    },
    [persistPlaylists],
  )

  // 批量移除：页面层已经做过一次二次确认，这里只做一次原子过滤，
  // 不能逐首调用 removeTrackFromPlaylist，否则会弹 N 次确认。
  /** @type {(id: string, targets: (number | string)[]) => number} */
  const removeTracksFromPlaylist = useCallback(
    (id, targets) => {
      if (!id || !Array.isArray(targets) || !targets.length) return 0
      const pl = myPlaylistsRef.current.find((p) => p.id === id)
      if (!pl) return 0
      // 调用方可能传 key，也可能传旧下标；统一在这里转成 key 集合，
      // 之后按 key 过滤，不再依赖会漂移的下标。
      const drop = new Set()
      for (const target of targets) {
        const idx = typeof target === 'number' ? target : -1
        const track = idx >= 0 ? pl.tracks[idx] : pl.tracks.find((t) => baseKey(t.key) === baseKey(target))
        if (track?.key) drop.add(baseKey(track.key))
      }
      if (!drop.size) return 0
      const removed = pl.tracks.filter((t) => drop.has(baseKey(t.key))).length
      persistPlaylists((prev) =>
        prev.map((p) =>
          p.id === id ? { ...p, tracks: p.tracks.filter((t) => !drop.has(baseKey(t.key))) } : p,
        ),
      )
      return removed
    },
    [persistPlaylists],
  )

  return {
    myPlaylists,
    persistPlaylists,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addTracksToPlaylist,
    removeTrackFromPlaylist,
    removeTracksFromPlaylist,
    moveTrackInPlaylist,
    toggleTrackInPlaylist,
    setPlaylistCover,
    importPlaylist,
  }
}
