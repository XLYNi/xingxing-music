/*
 * DownloadContext 的值构造：下载列表、任务队列与下载动作。
 *
 * 下载进度是高频写入，单独成 Context 后，Library / Playlist / Search 等
 * 不关心下载的页面不会再跟着刷新。字段与 useDownloads 的返回值保持同名。
 */
import { useMemo } from 'react'

/**
 * @typedef {Object} DownloadContextArgs
 * @property {any[]} downloads
 * @property {boolean} downloadsLoading
 * @property {Map<string, any> | null} downloadTasks
 * @property {(track: any) => void} downloadTrack
 * @property {(tracks: any[]) => void} downloadTracks
 * @property {(id: string) => void} cancelDownload
 * @property {() => void} refreshDownloads
 * @property {any[]} downloadsTracks
 */

/** @param {DownloadContextArgs} args */
export default function useDownloadContextValue({
  downloads,
  downloadsLoading,
  downloadTasks,
  downloadTrack,
  downloadTracks,
  cancelDownload,
  refreshDownloads,
  downloadsTracks,
}) {
  return useMemo(
    () => ({
      downloads,
      downloadsLoading,
      downloadTasks,
      downloadTrack,
      downloadTracks,
      cancelDownload,
      refreshDownloads,
      downloadsTracks,
    }),
    [
      downloads,
      downloadsLoading,
      downloadTasks,
      downloadTrack,
      downloadTracks,
      cancelDownload,
      refreshDownloads,
      downloadsTracks,
    ],
  )
}
