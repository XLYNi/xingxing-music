/*
 * 桌面歌词窗（desktop-lyrics.html + desktop-lyrics.js）的渲染侧类型。
 * 桥由 electron/lyrics-preload.cjs 通过 contextBridge 暴露为 window.lyricsAPI，
 * 这里给渲染脚本一份形状声明，避免这份独立 DOM 脚本长期落在类型门之外。
 */

/** 单个字的逐字时间轴（主窗从歌词源解析后下发；没有时就按整行均分近似）。 */
interface LyricsChar {
  text?: string
  start?: number
  dur?: number
}

/** 一行歌词。time/end 是原始音频时间，主窗已在 time 上叠好偏移。 */
interface LyricsLine {
  text?: string
  trans?: string
  time?: number
  end?: number
  chars?: LyricsChar[]
}

/** 主进程推给歌词窗的整包数据。 */
interface DesktopLyricsData {
  theme?: string
  offset?: number
  lines?: LyricsLine[]
  index?: number
  time?: number
  playing?: boolean
  title?: string
  // 切歌标识：浮窗用它判断是否要重算“整首歌统一字号”
  key?: string
  // 切歌后歌词还没回来：lines 为空但这是「正在加载」，不是「这首没有歌词」
  loading?: boolean
}

/** 4 Hz 的轻量进度包。 */
interface DesktopLyricsProgress {
  index?: number
  time?: number
  progress?: number
}

/** 鼠标轮询包：over 控制控制条浮出，nearUnlock 控制锁定态解锁胶囊浮出，interactive 控制点击穿透。 */
interface DesktopLyricsHover {
  over?: boolean
  nearUnlock?: boolean
  interactive?: boolean
}

/** 歌词窗偏好，存主进程 xx-app-settings.json，与主窗设置页共用。 */
interface DesktopLyricsPrefs {
  configured?: boolean
  fontLevel?: number
  scale?: number
  layout?: string
  palette?: string
  opacity?: number
  locked?: boolean
  pin?: boolean
}

interface DesktopLyricsSettingsResult {
  ok?: boolean
  lyrics?: DesktopLyricsPrefs
}

interface LyricsWindowAPI {
  onData(cb: (data: DesktopLyricsData) => void): () => void
  onProgress?(cb: (data: DesktopLyricsProgress) => void): () => void
  onHover?(cb: (data: DesktopLyricsHover) => void): () => void
  onSettings?(cb: (prefs: DesktopLyricsPrefs) => void): () => void
  setInteractionState?(state: { locked?: boolean; menuOpen?: boolean; scale?: number }): void
  setPin?(on: boolean): void
  dragStart?(): void
  dragEnd?(): void
  onDragEnded?(cb: () => void): () => void
  fit?(size: { width?: number; height?: number; contentTop?: number }): void
  command(cmd: string | undefined): void
  openSettingsMenu?(anchor: { left: number; top: number; right: number; bottom: number }): Promise<boolean>
  closeSettingsMenu?(): void
  onMenuClosed?(cb: () => void): () => void
  close(): Promise<void> | void
  getSettings?(): Promise<DesktopLyricsSettingsResult>
  setSettings(patch: DesktopLyricsPrefs): Promise<DesktopLyricsSettingsResult>
}

/** 独立设置菜单浮窗（desktop-lyrics-menu.html）的渲染侧类型。 */
interface LyricsMenuAPI {
  getSettings(): Promise<DesktopLyricsSettingsResult>
  setSettings(patch: DesktopLyricsPrefs): Promise<DesktopLyricsSettingsResult>
  onSettings(cb: (prefs: DesktopLyricsPrefs) => void): () => void
  fit(size: { width: number; height: number }): void
  close(): void
  closeLyrics(): void
}

interface Window {
  lyricsAPI: LyricsWindowAPI
  lyricsMenuAPI: LyricsMenuAPI
}
