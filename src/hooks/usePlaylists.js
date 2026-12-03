/*
 * 自建歌单状态与增删改，储存边界与本地曲库同级。
 * App 只消费 myPlaylists 与稳定动作；纯校验/归一化在 lib/playlists.js，读写盘在 usePlaylistPersistence.js。
 */
import { useCallback } from 'react'
import { baseKey } from '../lib/trackUtils.js'
import { useConfirm } from '../ui/ConfirmDialog.jsx'
import usePlaylistPersistence from './usePlaylistPersistence.js'
import {
  DEFAULT_PLAYLIST_ID,
  DEFAULT_PLAYLIST_NAME,
  MAX_COVER_LENGTH,
  MAX_PLAYLISTS,
  MAX_PLAYLIST_TRACKS,
  cleanCover,
  isTrackShape,
  totalTrackCount,
} from '../lib/playlists.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').Playlist} Playlist */

/** @param {{ setToast?: (toast: { text: string }) => void }} args */
export default function usePlaylists({ setToast }) {
  const confirm = useConfirm()
  const { myPlaylists, myPlaylistsRef, persistPlaylists } = usePlaylistPersistence({ setToast })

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
    [myPlaylistsRef, persistPlaylists, setToast],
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
    [myPlaylistsRef, persistPlaylists, setToast],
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
    [myPlaylistsRef, persistPlaylists, setToast],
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
    [myPlaylistsRef, persistPlaylists, setToast],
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
    [myPlaylistsRef, persistPlaylists, setToast],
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
    [myPlaylistsRef, persistPlaylists, setToast],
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
    [myPlaylistsRef, persistPlaylists, confirm, setToast],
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
    [myPlaylistsRef, persistPlaylists],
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
