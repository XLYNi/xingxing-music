/* 续播快照：把"播放现场"压成可序列化的精简对象，并给出脏检查指纹。 */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {Partial<Track> & { url?: string }} SnapshotTrack */
/** @typedef {{ list?: SnapshotTrack[], ctxId?: string, id?: string, random?: boolean, bagKey?: string }} SnapshotContext */

// 恢复现场后 audio 还没设 src / 元数据未就绪时，audio.currentTime 恒为 0，若直接用它写盘会把刚从磁盘读回的断点清零（重启一次就丢）。此时改用内存里的
// restoreSeek，只有 audio 真正加载后才信它的 currentTime。
/** @param {HTMLAudioElement | null | undefined} audio @param {number} restoreSeek */
export function savedTime(audio, restoreSeek) {
  const ready = !!(audio && audio.src && audio.readyState >= 1)
  const value = ready ? audio.currentTime : restoreSeek
  // Infinity / NaN 不能进快照，JSON 会把它们写成 null，恢复时又被当成 0。
  return Number.isFinite(value) && value > 0 ? value : 0
}

// 快照只保留恢复播放/渲染真正消费的字段。`pinyin`、`artists`、`year`、
// `trackNo`、`discNo`、`codec` 这些只服务本地曲库页的搜索/展示，恢复时可由列表重算，不必每 15 秒跟着整份播放现场写盘；`musicInfo` 是落雪取流/歌词的必需字段，保留。
const TRACK_FIELDS = [
  'key',
  'source',
  'title',
  'artist',
  'image',
  'duration',
  'platform',
  'mid',
  'path',
  'url',
  'album',
  'musicInfo',
]
/** @param {SnapshotTrack | null | undefined} t @returns {SnapshotTrack | null | undefined} */
const compactTrack = (t) => {
  if (!t || typeof t !== 'object') return t
  /** @type {Record<string, unknown>} */
  const out = {}
  for (const f of TRACK_FIELDS) if (t[f] !== undefined) out[f] = t[f]
  return /** @type {SnapshotTrack} */ (out)
}

// 同一份上下文列表与队列内容完全一致时，快照只存一份；恢复端在
// `playContext.list` 缺省时本来就会回落到当前队列。
/**
 * @typedef {Object} SnapshotArgs
 * @property {SnapshotTrack[] | null | undefined} playlist
 * @property {number} currentIndex
 * @property {number} currentTime
 * @property {number} volume
 * @property {boolean} muted
 * @property {string} playMode
 * @property {number} playbackRate
 * @property {number} lyricOffset
 * @property {SnapshotContext} [ctx]
 * @property {{ key: string, order: number[], pos: number }} bag
 */

/** @param {unknown} a @param {unknown} b */
const sameTrackKeys = (a, b) => {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (String(trackKey(a[i])) !== String(trackKey(b[i]))) return false
  }
  return true
}

/** @param {SnapshotArgs} args */
export function buildSnapshot({
  playlist,
  currentIndex,
  currentTime,
  volume,
  muted,
  playMode,
  playbackRate,
  lyricOffset,
  ctx,
  bag,
}) {
  const list = Array.isArray(playlist) ? playlist.map(compactTrack) : playlist
  const ctxRaw = ctx?.list || []
  const ctxList = sameTrackKeys(ctxRaw, playlist) ? null : ctxRaw.map(compactTrack)
  const time = Number.isFinite(currentTime) && currentTime > 0 ? currentTime : 0
  return {
    playlist: list,
    currentIndex,
    currentTime: time,
    volume,
    muted,
    playMode,
    playbackRate,
    lyricOffset,
    playContext: {
      ...(ctxList ? { list: ctxList } : {}),
      ctxId: ctx?.ctxId || '',
      id: ctx?.id || '',
      random: !!ctx?.random,
      bagKey: ctx?.bagKey || '',
    },
    shuffleBag: { key: bag.key, order: bag.order, pos: bag.pos },
  }
}

// 脏检查：除播放进度（按 10 秒粒度归一）外内容没变就不写盘。
// 不对整份快照做 JSON.stringify：队列与上下文各 100 首时可达数百 KB，
// 每 15 秒序列化一次只为比较字符串，代价过高。
// 改用分段轻量指纹：曲目取 id/mid/url 拼成 FNV-1a，100 首量级只需几十微秒，
// 且能识别队列「长度相同但中间项变化」的情况。
/** @param {unknown} t */
const trackKey = (t) => {
  const v = /** @type {{ key?: unknown, id?: unknown, mid?: unknown, url?: unknown, path?: unknown }} */ (
    t || {}
  )
  return String(v.key ?? v.id ?? v.mid ?? v.url ?? v.path ?? '')
}
/** @param {string} str */
const fnv1a = (str) => {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}
/** @param {Array<SnapshotTrack | null | undefined> | null | undefined} list */
const hashList = (list) => fnv1a((list || []).map(trackKey).join('|'))

/** @param {ReturnType<typeof buildSnapshot>} s */
export const snapshotFingerprint = (s) => {
  const pl = s.playlist || []
  const cl = s.playContext?.list || []
  const bag = s.shuffleBag
  return [
    Math.round((Number(s.currentTime) || 0) / 10),
    s.currentIndex,
    pl.length,
    hashList(pl),
    cl.length,
    hashList(cl),
    s.playContext?.ctxId || '',
    s.playContext?.id || '',
    s.playContext?.random ? 1 : 0,
    s.playContext?.bagKey || '',
    s.volume,
    s.muted ? 1 : 0,
    s.playMode,
    s.playbackRate,
    s.lyricOffset,
    bag.key || '',
    bag.pos,
    fnv1a((bag.order || []).join(',')),
  ].join('~')
}
