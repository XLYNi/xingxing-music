/*
 * 自建歌单的纯逻辑：形状校验、默认歌单补齐、启动期并发编辑合并。
 *
 * 这里不碰 React 与 IPC，方便在 Node 里直接单测；usePlaylists 只负责状态与用户动作。
 */
import { baseKey } from './trackUtils.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').Playlist} Playlist */

/* 固定默认歌单：侧栏「我的喜欢」永远指向这一份，用户新建的歌单排在它后面。id 不随用户改名变化，收藏/拖拽/播放上下文都按这个 id 走。 */
export const DEFAULT_PLAYLIST_ID = 'default-liked'
export const DEFAULT_PLAYLIST_NAME = '我的喜欢'
export const MAX_PLAYLISTS = 500
export const MAX_PLAYLIST_TRACKS = 20000
// 封面以 data URL 存进歌单 JSON；超过 1.5MB 的图会让整份歌单读写变慢，
// 页面侧会先压缩，这里再做一次硬上限兜底。
export const MAX_COVER_LENGTH = 1.5 * 1024 * 1024

/** @param {unknown} p @returns {p is Playlist} */
export const isPlaylistShape = (p) =>
  !!p &&
  typeof p === 'object' &&
  'id' in p &&
  typeof p.id === 'string' &&
  !!p.id &&
  'tracks' in p &&
  Array.isArray(p.tracks)

/** @param {unknown} t @returns {t is Track} */
export const isTrackShape = (t) =>
  !!t && typeof t === 'object' && 'key' in t && typeof t.key === 'string' && !!t.key

/** @param {unknown} value @returns {string} */
export const cleanCover = (value) => {
  const text = String(value || '')
  if (!text || text.length > MAX_COVER_LENGTH) return ''
  return /^(data:image\/|https?:\/\/)/i.test(text) ? text : ''
}

/** @param {Playlist[] | null | undefined} list @returns {number} */
export const totalTrackCount = (list) =>
  (Array.isArray(list) ? list : []).reduce(
    (sum, p) => sum + (Array.isArray(p?.tracks) ? p.tracks.length : 0),
    0,
  )

/** @returns {Playlist} */
export const makeDefaultPlaylist = () => ({
  id: DEFAULT_PLAYLIST_ID,
  name: DEFAULT_PLAYLIST_NAME,
  tracks: [],
  createdAt: 0,
  isDefault: true,
})

/** @param {Playlist} p @returns {Playlist} */
export const normalizePlaylist = (p) => ({
  ...p,
  isDefault: p.id === DEFAULT_PLAYLIST_ID,
  name: p.id === DEFAULT_PLAYLIST_ID ? DEFAULT_PLAYLIST_NAME : String(p.name || ''),
  cover: cleanCover(p.cover),
  tracks: p.tracks.filter(isTrackShape),
})

/** @param {unknown} p @returns {boolean} */
export const isCanonicalPlaylist = (p) =>
  isPlaylistShape(p) &&
  p.tracks.every(isTrackShape) &&
  p.isDefault === (p.id === DEFAULT_PLAYLIST_ID) &&
  p.name === (p.id === DEFAULT_PLAYLIST_ID ? DEFAULT_PLAYLIST_NAME : String(p.name || ''))

/** @param {unknown[] | null | undefined} list @returns {Playlist[]} */
export const withDefaultPlaylist = (list) => {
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
export const mergeDefaultPlaylist = (diskDefault, pendingDefault) => {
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
