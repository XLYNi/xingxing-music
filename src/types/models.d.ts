/*
 * 渲染层共享媒体模型。
 *
 * 这里只声明跨页面/ hooks 真正共享的字段，具体音源适配器仍可在自己的边界
 * 里扩展。字段保持可选，避免把某一家的返回形状当成全局契约。
 */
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
