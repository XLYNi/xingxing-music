/* QQ 音乐音源共享类型：仅声明本项目实际调用到的 SDK 方法与响应形状。 */
/**
 * qqmusic-api-enhanced 是外部 ESM SDK，方法集合随版本变化；这里只声明
 * 本项目实际调用的方法，参数保持 SDK 原始形状。
 *
 * 注意 QqSdkApi 是“主进程手里的第三方 SDK 句柄”，与渲染层
 * `src/types/electronApi.d.ts` 的 `QqApi`（preload 暴露的 IPC 方法集合）不是同一个对象，
 * 不要试图把两者合并成一份契约。
 * @typedef {{
 *   requestCgi: (module: string, method: string, param: Record<string, unknown>, options?: RequestOptions) => Promise<unknown>,
 *   song_url?: (...args: unknown[]) => Promise<unknown>,
 *   user_playlist?: (...args: unknown[]) => Promise<unknown>,
 *   playlist_track_all?: (...args: unknown[]) => Promise<unknown>,
 * }} QqSdkApi
 * @typedef {{
 *   method?: string,
 *   headers?: Record<string, string>,
 *   body?: string | Buffer,
 *   signal?: AbortSignal | null,
 *   platform?: string,
 *   sign?: boolean,
 *   cookie?: string,
 *   timeout?: number,
 * }} RequestOptions
 * @typedef {{
 *   mid?: string,
 *   songmid?: string,
 *   songid?: string | number,
 *   title?: string,
 *   songname?: string,
 *   name?: string,
 *   artist?: string,
 *   singer?: Array<{ name?: string }> | { name?: string },
 *   singers?: Array<{ name?: string }> | { name?: string },
 *   album?: { name?: string, mid?: string },
 *   albumname?: string,
 *   albummid?: string,
 *   duration?: number,
 *   interval?: number,
 *   data?: QqSong,
 *   [field: string]: unknown,
 * }} QqSong
 * @typedef {{
 *   mid?: string,
 *   songid?: string | number,
 *   title?: string,
 *   artist?: string,
 *   album?: string,
 *   duration?: number,
 *   image?: string,
 * }} QqMappedTrack
 * @typedef {'song_url' | 'user_playlist' | 'playlist_track_all'} QqPackageMethod
 * @typedef {'standard' | 'high' | 'lossless'} QqQuality
 * @typedef {{ data?: { song?: { list?: QqSong[] } } }} QqSearchResponse
 * @typedef {{ lyric?: string, trans?: string }} QqLyricResponse
 * @typedef {{
 *   body?: {
 *     urls?: Record<string, string>,
 *     data?: Array<{ url?: string }>,
 *     raw?: { msg?: string },
 *     message?: string,
 *   },
 * }} QqPackagePlayResponse
 * @typedef {{
 *   req_0?: { data?: { midurlinfo?: Array<{ purl?: string }>, sip?: string[], msg?: string } },
 * }} QqLegacyPlayResponse
 * @typedef {{ tid?: string | number, dirName?: string, songNum?: number }} QqPlaylist
 * @typedef {{ body?: { data?: { v_playlist?: QqPlaylist[] }, songs?: QqSong[], total?: number } }} QqPackageListResponse
 * @typedef {{
 *   body?: {
 *     code?: number,
 *     msg?: string,
 *     dirinfo?: { title?: string, songnum?: number },
 *     total_song_num?: number,
 *     songlist?: QqSong[],
 *     hasmore?: boolean,
 *   },
 * }} QqFavoriteResponse
 * @typedef {{ body?: { VecSongs?: Array<{ Track?: QqSong }> } }} QqRadarResponse
 * @typedef {{ body?: { tracks?: QqSong[] } }} QqRadioResponse
 * @typedef {{ song?: Array<{ songId?: string | number }>, title?: string }} QqHotDetailData
 * @typedef {{ body?: { data?: QqHotDetailData, GetDetail?: { data?: QqHotDetailData }, req_0?: { data?: QqHotDetailData } } }} QqHotDetailResponse
 * @typedef {{ data?: { tracks?: QqSong[] }, tracks?: QqSong[] }} QqHotTrackData
 * @typedef {{ body?: QqHotTrackData & { CgiGetTrackInfo?: QqHotTrackData, req_0?: QqHotTrackData } }} QqHotTracksResponse
 * @typedef {{
 *   ok: boolean,
 *   url?: string,
 *   quality?: QqQuality,
 *   preview?: boolean,
 *   needVip?: boolean,
 *   msg?: string,
 * }} QqPlayResult
 * @typedef {{
 *   ok?: boolean,
 *   yrc?: string,
 *   title?: string,
 *   artist?: string,
 *   duration?: number,
 *   songid?: string | number,
 *   at: number,
 *   msg?: string,
 * }} QrcCacheEntry
 * @typedef {import('electron').IpcMainInvokeEvent} QqIpcEvent
 * @typedef {{
 *   keyword?: string,
 *   page?: number,
 *   count?: number,
 *   sessionId?: string,
 *   mid?: string,
 *   quality?: string,
 *   opts?: { title?: string, artist?: string, duration?: number },
 *   limit?: number,
 *   start?: number,
 *   pages?: number,
 *   startPage?: number,
 *   excludeMids?: unknown[],
 * }} QqIpcPayload
 * @typedef {(event: QqIpcEvent, payload: QqIpcPayload) => Promise<unknown>} QqIpcHandler
 */

module.exports = {}
