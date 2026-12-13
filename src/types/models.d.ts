/*
 * 渲染层共享媒体模型。
 *
 * 这里只声明跨页面/ hooks 真正共享的字段，具体音源适配器仍可在自己的边界
 * 里扩展。字段保持可选，避免把某一家的返回形状当成全局契约。
 */
/** 同一首歌在其他平台的落雪条目，主源明确无版权/无音源时依次回退。 */
export interface TrackAlt {
  platform?: string
  mid?: string
  id?: string
  title?: string
  artist?: string
  duration?: number
  musicInfo?: Record<string, unknown>
}

export interface Track {
  key: string
  title?: string
  artist?: string
  album?: string
  image?: string | null
  duration?: number
  source?: string
  platform?: string
  mid?: string
  id?: string
  path?: string
  name?: string
  musicInfo?: Record<string, unknown>
  alts?: TrackAlt[]
  [field: string]: unknown
}

/** 音源返回的原始搜索条目；进入列表前由 toOnlineTrack 归一成 Track。 */
export interface SearchTrack {
  __source?: string
  platform?: string
  mid?: string
  id?: string
  songmid?: string
  title?: string
  artist?: string
  image?: string | null
  duration?: number
  musicInfo?: Record<string, unknown>
  [field: string]: unknown
}

export interface Playlist {
  id: string
  name: string
  tracks: Track[]
  cover?: string
  createdAt?: number
  isDefault?: boolean
  [field: string]: unknown
}

export interface FeedBoard {
  id?: string
  name?: string
  title?: string
  sub?: string
  platform?: string
  cover?: string
  icon?: string
  tone?: string
  tracks?: Track[]
  [field: string]: unknown
}

export interface DetailList {
  kind: string
  title?: string
  sub?: string
  listId?: string
  id?: string
  tracks?: Track[]
  [field: string]: unknown
}

export interface TrackRowExtra {
  tabIndex?: number
  onNavigate?: (to: number | 'start' | 'end') => void
  onRowFocus?: (index: number) => void
  rowRef?: import('react').Ref<HTMLDivElement>
  setSize?: number
}

export interface FeedResult {
  ok?: boolean
  msg?: string
  name?: string
  needLogin?: boolean
  aborted?: boolean
  list?: Track[]
  partial?: boolean
  total?: number
  nextPage?: number | null
  hasMore?: boolean
  scene?: string
  sceneId?: string | number
  boards?: FeedBoard[]
  platforms?: string[]
  failedBatches?: number
}

export type DiscoverState = Record<string, FeedResult | null>

/** 播放失败后用于重试的现场：曲目、队列下标与失败时的进度。 */
export interface FailedTrack {
  track: Track
  index: number
  time?: number
}

/** 换歌词弹层里的候选：歌词源返回的完整曲目，附带来源标识。 */
export interface LyricCandidate extends Track {
  __source: 'qq' | 'netease' | 'lx'
  __trackKey?: string
}

/** Wallpaper Engine 扫描到的可用工程。 */
export interface LiveProject {
  id?: string
  entryUrl?: string
  previewUrl?: string
  title?: string
  type?: string
  supported?: boolean
  reason?: string
  [field: string]: unknown
}
