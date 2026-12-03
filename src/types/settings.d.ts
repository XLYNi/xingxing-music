/*
 * 设置与弹层共享模型。
 *
 * 这些形状与 settingsNormalize.js 的默认值一一对应；字段保持具体类型，
 * 避免用 any 把设置读写路径变成无约束的字典。
 */

export interface SettingsSaveResult {
  ok?: boolean
  msg?: string
}

export interface PlaybackPrefs {
  defaultMode: string
  restoreSession: boolean
  autoSkipFailed: boolean
  fadeInMs: number
  crossfadeMs: number
  outputDevice: string
}

export interface DownloadPrefs {
  dir: string
  concurrency: number
}

export interface SystemPrefs {
  autoLaunch: boolean
  minimizeToTray: boolean
  globalShortcuts: boolean
}

export interface SourcePrefs {
  enabled: Record<string, boolean>
  order: string[]
}

export interface LibraryWatch {
  folders: string[]
}

export interface LyricsPrefs {
  fontLevel: number
  scale: number
  layout: string
  palette: string
  locked: boolean
  pin: boolean
  opacity: number
  offset?: number
}

export interface CachePrefs {
  enabled: boolean
  limitGb: number
  dir: string
}

/** 主进程 publicSettings() 的公开视图；所有字段都可能来自旧版本或缺失。 */
export interface UISettingsPayload {
  closeAction?: string
  theme?: string
  fontScale?: number
  liquidGlass?: number
  mediaKeys?: boolean
  reduceMotion?: boolean
  reduceTransparency?: boolean
  audioQuality?: unknown
  playback?: Partial<PlaybackPrefs>
  downloads?: Partial<DownloadPrefs>
  cache?: Partial<CachePrefs>
  system?: Partial<SystemPrefs>
  sources?: Partial<SourcePrefs>
  libraryWatch?: Partial<LibraryWatch>
  shortcuts?: Record<string, string>
  lyrics?: Partial<LyricsPrefs>
  schemaVersion?: number
}

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastMessage {
  text: string
  action?: ToastAction
  /** 驻留时长（毫秒）；缺省时使用全局默认。 */
  duration?: number
}

export interface ConfirmOptions {
  title?: string
  message?: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

export type ConfirmFn = (options: string | ConfirmOptions) => Promise<boolean>
