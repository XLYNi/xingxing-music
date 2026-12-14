/*
 * preload 暴露给渲染层的静态契约。
 *
 * 这里按 preload.cjs 的命名空间逐方法声明，再由 ElectronFlatApi 合成扁平视图。
 * 参数里的 unknown 只用于真正跨进程的任意 JSON（曲目、设置补丁、播放快照），
 * 返回结构必须在这里收敛，避免调用点靠 any 猜字段。
 */
import type { FeedResult, LiveProject, Playlist, Track } from './models'
import type { LyricsPrefs, UISettingsPayload } from './settings'

export type Unsubscribe = () => void

export interface IpcResult {
  ok?: boolean
  msg?: string
  canceled?: boolean
  [key: string]: unknown
}

export interface LocalAudioFile {
  path: string
  name: string
  title?: string
  artist?: string
  album?: string
  duration?: number
  [field: string]: unknown
}

export interface LyricFileResult extends IpcResult {
  content?: string
  name?: string
}

export interface LibraryWatchPayload {
  files?: LocalAudioFile[]
  removed?: string[]
}

export interface AudioFolderPickResult extends IpcResult {
  files?: LocalAudioFile[]
  truncated?: boolean
  reason?: string
  metadataTruncated?: boolean
}

export interface AudioScanProgress {
  count?: number
  total?: number
  parsed?: number
  parsing?: boolean
  done?: boolean
}

export interface WallpaperPickResult extends IpcResult {
  kind?: string
  url?: string
  poster?: string
  [field: string]: unknown
}

export interface WallpaperScanResult extends IpcResult {
  projects?: LiveProject[]
  unsupportedCount?: number
  roots?: number
}

export interface DownloadFile {
  path: string
  name: string
  size?: number
  mtime?: number
}

export interface DownloadTask {
  /** 渲染层的曲目键（track.key），任务表的键与取消入口都用它 */
  id: string
  /** 主进程 sha1 job id；进度事件到达后才有值，取消时也接受这个值 */
  jobId?: string
  title: string
  artist: string
  progress: number
  state: 'queued' | 'active' | 'done' | 'cancelling'
}

export interface DownloadProgressPayload {
  /** 主进程 sha1 job id */
  id?: string
  /** 渲染层传下去的曲目键，主进程原样回传 */
  key?: string
  received?: number
  total?: number
  state?: DownloadTask['state']
}

export interface DownloadResult extends IpcResult {
  path?: string
  name?: string
  preview?: boolean
}

export interface CachedAudioResult extends IpcResult {
  url?: string
  quality?: string
}

export interface MediaCorsResult {
  allow?: boolean
}

export interface PlayUrlResult extends IpcResult {
  url?: string
  quality?: string
  preview?: boolean
  clipStartMs?: number
}

/** 取流只需要这些字段；跨源兜底时可能没有稳定 key。 */
export interface TrackPayload {
  key?: string
  source?: string
  platform?: string
  mid?: string
  id?: string
  title?: string
  artist?: string
  duration?: number
  musicInfo?: Record<string, unknown>
  [field: string]: unknown
}

export interface LyricResult extends IpcResult {
  lyric?: string
  trans?: string
  yrc?: string
}

/** 取歌词只需要这些字段；在线曲目可能还没补齐 key。 */
export interface LyricTrackPayload {
  platform?: string
  mid?: string
  title?: string
  artist?: string
  musicInfo?: Record<string, unknown>
  [field: string]: unknown
}

export interface FeedBoardsResult extends FeedResult {
  cached?: boolean
  filtered?: boolean
  t?: number
}

export interface PlaylistLoadResult {
  ok?: boolean
  data?: Playlist[] | null
  msg?: string
}

export interface LibraryLoadResult {
  ok?: boolean
  data?: Track[] | null
  msg?: string
}

export interface LoginStatusResult extends IpcResult {
  loggedIn?: boolean
  uin?: string
  nickname?: string
  validated?: boolean
  offline?: boolean
  present?: boolean
}

export interface QrResult extends IpcResult {
  sessionId?: string
  qrimg?: string
  code?: number
}

export interface AudioQualitySizeResult extends IpcResult {
  sizes?: Record<string, { bytes?: number }>
}

export interface MediaState {
  playing: boolean
  title: string
  artist: string
}

export interface LyricsSettingsResult extends IpcResult {
  lyrics?: Partial<LyricsPrefs>
}

export interface AppInfoResult extends IpcResult {
  version?: string
  packaged?: boolean
  electron?: string
  chrome?: string
  platform?: string
  dataDir?: string
  downloadsDir?: string
  update?: AppUpdateState
}

export interface AppUpdateState {
  ok?: boolean
  state?: string
  message?: string
  downloadProgress?: number
  feedHost?: string
  notes?: string
}

export interface UpdateManifestResult extends IpcResult {
  hasUpdate?: boolean
  version?: string
  current?: string
  notes?: string
}

export interface CacheTrackInfo {
  title?: string
  artist?: string
  received: number
  total: number
}

export interface AudioCacheInfo extends IpcResult {
  count?: number
  usedBytes?: number
  limitBytes?: number
  dir?: string
  active?: number
  queued?: number
  activeTrack?: CacheTrackInfo | null
}

export interface CacheItem {
  key: string
  title?: string
  artist?: string
  album?: string
  source?: string
  quality?: string
  size: number
}

export interface AudioCacheListResult extends IpcResult {
  items?: CacheItem[]
}

export interface CacheDirResult extends IpcResult {
  dir?: string
  restartRequired?: boolean
}

export interface CustomEngine {
  id: string
  label: string
  enabled: boolean
  platforms?: string[]
  description?: string
  fileExists?: boolean
  integrityOk?: boolean
  sha256?: string
  originalName?: string
  version?: string
  size?: number
}

export interface CustomEngineListResult extends IpcResult {
  engines?: CustomEngine[]
}

export interface CustomEngineImportResult extends CustomEngineListResult {
  duplicate?: boolean
  engine?: CustomEngine
}

export interface EngineUpdateInfo {
  id?: string
  label?: string
  ok?: boolean
  error?: string
  currentVersion?: string
  latestVersion?: string
  latestSha256?: string
  updateAvailable?: boolean
  contentChanged?: boolean
  detail?: string
  downloadUrl?: string
  [field: string]: unknown
}

export interface EngineUpdateResult extends IpcResult {
  engines?: EngineUpdateInfo[]
}

export interface LibraryApi {
  openAudioFiles(): Promise<LocalAudioFile[]>
  /** 资源管理器拖入：按绝对路径解析标签，走与文件选择器同一条放行逻辑 */
  parseAudioPaths(paths: string[]): Promise<LocalAudioFile[]>
  /** 把拖进来的 File 换成真实路径（Electron 32 起渲染层拿不到 File.path） */
  pathOfFile(file: File): string
  imageDataUrl(url: string): Promise<string | null>
  openAudioFolder(): Promise<AudioFolderPickResult>
  openLyricFile(): Promise<LyricFileResult>
  revealInFolder(filePath: string): Promise<IpcResult>
  wallpaperPickDynamic(): Promise<WallpaperPickResult>
  wallpaperScanWe(opts?: unknown): Promise<WallpaperScanResult>
  wallpaperPickWeFolder(): Promise<WallpaperScanResult>
  wallpaperPruneAssets(activeIds: string[]): Promise<IpcResult>
  chooseLibraryWatchFolder(): Promise<{ ok?: boolean; folder?: string; msg?: string }>
  retryLibraryWatch(force?: boolean): Promise<IpcResult>
  onLibraryWatchFiles(cb: (payload: LibraryWatchPayload) => void): Unsubscribe
  onLibraryWatchStatus(cb: (info: { error?: string } | null) => void): Unsubscribe
  onAudioScanProgress(cb: (info: AudioScanProgress | null) => void): Unsubscribe
}

export interface DownloadsApi {
  downloadTrack(track: Track, quality?: string, clientKey?: string): Promise<DownloadResult>
  cancelDownload(id: string): Promise<IpcResult>
  listDownloads(): Promise<DownloadFile[]>
  openDownloadsDir(): Promise<IpcResult>
  chooseDownloadsDir(): Promise<{ ok?: boolean; dir?: string; msg?: string }>
  onDownloadProgress(cb: (payload: DownloadProgressPayload) => void): Unsubscribe
}

export interface CacheApi {
  getCachedAudio(track: Track, quality?: string): Promise<CachedAudioResult>
  putAudioCache(track: Track, quality: string | undefined, url: string): Promise<IpcResult>
  invalidateCachedAudio(track: Track, quality?: string): Promise<IpcResult>
  getAudioCacheInfo(): Promise<AudioCacheInfo>
  listAudioCache(limit?: number): Promise<AudioCacheListResult>
  removeCachedAudio(key: string): Promise<IpcResult>
  clearAudioCache(): Promise<IpcResult>
  openAudioCacheDir(): Promise<IpcResult>
  chooseAudioCacheDir(): Promise<CacheDirResult>
  resetAudioCacheDir(): Promise<CacheDirResult>
  onAudioCacheChanged(cb: () => void): Unsubscribe
}

export interface MediaApi {
  checkMediaCors(url: string): Promise<MediaCorsResult>
}

export interface SearchApi {
  searchCancel(sessionId: string): void
}

/** 搜索联想词：word 是要填进搜索框的词，type 决定列表里的类型角标。 */
export interface SuggestItem {
  word: string
  type: 'song' | 'singer' | 'album' | 'mv'
  sub: string
}

export interface SuggestResult {
  ok: boolean
  list: SuggestItem[]
  msg?: string
}

export interface QqApi {
  qqSearch(keyword: string, page?: number, count?: number, sessionId?: string): Promise<FeedResult>
  qqSuggest(keyword: string): Promise<SuggestResult>
  qqPlayUrl(mid: string | undefined, quality?: string): Promise<PlayUrlResult>
  qqLyric(mid: string | undefined): Promise<LyricResult>
  qqQrc(opts: unknown): Promise<LyricResult>
  qqFavorite(limit?: number, start?: number): Promise<FeedResult>
  qqGuess(pages?: number, limit?: number, startPage?: number, excludeMids?: string[]): Promise<FeedResult>
  qqRadioTrack(
    pages?: number,
    limit?: number,
    startPage?: number,
    excludeMids?: string[],
  ): Promise<FeedResult>
  qqHot(limit?: number): Promise<FeedResult>
}

export interface NeteaseApi {
  neteaseQrCreate(): Promise<QrResult>
  neteaseQrCheck(sessionId: string): Promise<QrResult>
  neteaseLogout(): Promise<IpcResult>
  neteaseStatus(): Promise<LoginStatusResult>
  neteaseSearch(keyword: string, count?: number, offset?: number, sessionId?: string): Promise<FeedResult>
  neteaseSuggest(keyword: string): Promise<SuggestResult>
  neteasePlayUrl(id: string | undefined, quality?: string): Promise<PlayUrlResult>
  neteaseLyric(id: string | undefined): Promise<LyricResult>
  neteaseFavorite(limit?: number): Promise<FeedResult>
  neteaseHeartbeat(count?: number, seedId?: string): Promise<FeedResult>
  neteaseRoaming(pulls?: number, excludeIds?: string[]): Promise<FeedResult>
  neteaseRadar(): Promise<FeedResult>
}

export interface QishuiApi {
  qishuiQrCreate(): Promise<QrResult>
  qishuiQrCheck(sessionId: string): Promise<QrResult>
  qishuiLogout(): Promise<IpcResult>
  qishuiStatus(): Promise<LoginStatusResult>
  qishuiSearch(keyword: string, count?: number, offset?: number, sessionId?: string): Promise<FeedResult>
  qishuiSuggest(keyword: string): Promise<SuggestResult>
  qishuiPlayUrl(track: TrackPayload, quality?: string): Promise<PlayUrlResult>
  qishuiLyric(track: LyricTrackPayload): Promise<LyricResult>
  qishuiLiked(): Promise<FeedResult>
  qishuiRecent(limit?: number): Promise<FeedResult>
  qishuiFeed(playedMids?: string[], isFirst?: boolean): Promise<FeedResult>
  qishuiSceneFeed(playedMids?: string[], isFirst?: boolean, sceneModeId?: string): Promise<FeedResult>
  qishuiDislike(id: string | undefined): Promise<IpcResult>
}

export interface LxApi {
  lxSearch(
    keyword: string,
    platform?: string,
    count?: number,
    all?: boolean,
    page?: number,
    sessionId?: string,
  ): Promise<FeedResult>
  lxSuggest(keyword: string): Promise<SuggestResult>
  lxPlayUrl(track: TrackPayload, quality?: string): Promise<PlayUrlResult>
  lxLyric(track: LyricTrackPayload): Promise<LyricResult>
  lxToplist(): Promise<FeedBoardsResult>
  lxToplistKw(): Promise<FeedBoardsResult>
  lxToplistKwPeek(): Promise<FeedBoardsResult>
  lxCheckUpdates(): Promise<EngineUpdateResult>
  lxListCustomEngines(): Promise<CustomEngineListResult>
  lxImportCustomEngine(): Promise<CustomEngineImportResult>
  lxSetCustomEngineEnabled(id: string, enabled: boolean): Promise<IpcResult>
  lxRemoveCustomEngine(id: string): Promise<IpcResult>
}

export interface AuthApi {
  loginQrCreate(type: string): Promise<QrResult>
  loginQrCheck(sessionId: string): Promise<QrResult>
  loginLogout(): Promise<IpcResult>
  loginStatus(): Promise<LoginStatusResult>
}

export interface PlaybackApi {
  loadPlaybackState(): Promise<Record<string, unknown> | null>
  savePlaybackState(state: unknown): Promise<IpcResult>
  audioQualitySizes(payload: {
    source?: string
    track?: Track | null
    qualities?: string[]
  }): Promise<AudioQualitySizeResult>
  sendMediaState(state: MediaState): void
  onMediaCommand(cb: (action: string) => void): Unsubscribe
}

export interface LyricsFlatApi {
  desktopLyricsOpen(): Promise<boolean>
  desktopLyricsIsOpen(): Promise<boolean>
  desktopLyricsClose(): Promise<boolean>
  desktopLyricsUpdate(data: unknown): void
  desktopLyricsProgress(data: unknown): void
  onDesktopLyricsHidden(cb: () => void): Unsubscribe
  onDesktopLyricsCommand(cb: (command: string) => void): Unsubscribe
  desktopLyricsGetSettings(): Promise<LyricsSettingsResult>
  desktopLyricsSetSettings(patch: unknown): Promise<LyricsSettingsResult>
  onDesktopLyricsSettings(cb: (settings: Partial<LyricsPrefs>) => void): Unsubscribe
}

export interface WindowRawApi {
  minimize(): void
  maximize(): void
  isMaximized(): Promise<boolean>
  onMaximized(cb: (maximized: boolean) => void): Unsubscribe
  close(): void
}

/** 扁平视图在 raw 之外保留旧别名，调用点不用区分历史命名。 */
export interface WindowFlatApi extends WindowRawApi {
  onWindowMaximized(cb: (maximized: boolean) => void): Unsubscribe
}

export interface DataApi {
  loadPlaylists(): Promise<Playlist[] | PlaylistLoadResult>
  loadLocalLibrary(): Promise<LibraryLoadResult>
}

export interface SettingsApi {
  getCloseAction(): Promise<string>
  setCloseAction(action: string): Promise<IpcResult>
  onCloseActionChanged(cb: (action: string) => void): Unsubscribe
  onMediaKeysChanged(cb: (enabled: boolean) => void): Unsubscribe
  getUISettings(): Promise<UISettingsPayload>
  setUISettings(patch: Partial<UISettingsPayload>): Promise<IpcResult>
  resetUISettings(): Promise<IpcResult>
  getAppInfo(): Promise<AppInfoResult>
  getAppUpdateStatus(): Promise<AppUpdateState>
  checkAppUpdate(): Promise<AppUpdateState>
  downloadAppUpdate(): Promise<AppUpdateState>
  installAppUpdate(): Promise<AppUpdateState>
  onAppUpdateStatus(cb: (state: AppUpdateState) => void): Unsubscribe
  checkUpdateManifest(): Promise<UpdateManifestResult>
  openManualUpdate(): Promise<IpcResult>
  openLanzouUpdate(): Promise<IpcResult>
  openDataDir(): Promise<IpcResult>
  exportBackup(): Promise<IpcResult & { count?: number }>
  importBackup(): Promise<IpcResult>
  relaunch(): Promise<void>
  onGlobalShortcut(cb: (action: string) => void): Unsubscribe
  clearAppCache(): Promise<IpcResult>
}

export interface DangerApi {
  deleteDownload(filePath: string): Promise<IpcResult>
  savePlaylists(payload: Playlist[]): Promise<IpcResult>
  savePlaylistsNow(payload: Playlist[]): Promise<IpcResult>
  saveLocalLibrary(payload: Track[]): Promise<IpcResult>
  savePlaybackStateNow(state: unknown): void
}

/** 渲染层使用的扁平 API。preload 的命名空间在 ElectronAPI() 里合并成这一份。 */
export type ElectronFlatApi = LibraryApi &
  DownloadsApi &
  CacheApi &
  MediaApi &
  SearchApi &
  QqApi &
  NeteaseApi &
  QishuiApi &
  LxApi &
  AuthApi &
  PlaybackApi &
  LyricsFlatApi &
  WindowFlatApi &
  DataApi &
  SettingsApi &
  DangerApi

export interface LyricsNamespaceApi {
  open: LyricsFlatApi['desktopLyricsOpen']
  isOpen: LyricsFlatApi['desktopLyricsIsOpen']
  close: LyricsFlatApi['desktopLyricsClose']
  update: LyricsFlatApi['desktopLyricsUpdate']
  progress: LyricsFlatApi['desktopLyricsProgress']
  onHidden: LyricsFlatApi['onDesktopLyricsHidden']
  onCommand: LyricsFlatApi['onDesktopLyricsCommand']
  getSettings: LyricsFlatApi['desktopLyricsGetSettings']
  setSettings: LyricsFlatApi['desktopLyricsSetSettings']
  onSettings: LyricsFlatApi['onDesktopLyricsSettings']
}

export interface SourcesApi {
  qq?: QqApi
  netease?: NeteaseApi
  qishui?: QishuiApi
  lx?: LxApi
}

export interface SearchNamespaceApi {
  cancel(sessionId: string): void
}

/** preload 实际暴露的命名空间；window 上还带有少量旧版扁平方法。 */
export interface ElectronRawApi {
  library?: LibraryApi
  downloads?: DownloadsApi
  cache?: CacheApi
  media?: MediaApi
  sources?: SourcesApi
  search?: SearchNamespaceApi
  auth?: AuthApi
  playback?: PlaybackApi
  lyrics?: LyricsNamespaceApi
  window?: WindowRawApi
  data?: DataApi
  settings?: SettingsApi
  danger?: DangerApi
  openAudioFiles?: LibraryApi['openAudioFiles']
  [key: string]: unknown
}
