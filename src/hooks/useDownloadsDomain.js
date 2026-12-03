/*
 * 下载域：下载列表、任务机、进度与 DownloadContext 值。
 *
 * 下载完成后的入队必须走播放内核，不能直接改 playbackStore。App 在播放
 * 会话建立后把内核的 enqueueTracks 显式注入，避免绕过随机袋/上下文维护。
 */
import useDownloads from './useDownloads.js'
import useDownloadContextValue from './useDownloadContextValue.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../lib/audioQuality.ts').AudioQualityBySource} AudioQualityBySource */
/** @typedef {import('../types/settings').ToastMessage} ToastMessage */

/**
 * @typedef {Object} DownloadsDomainArgs
 * @property {AudioQualityBySource} audioQuality
 * @property {import('react').MutableRefObject<Track[]>} localLibraryRef
 * @property {import('react').MutableRefObject<boolean>} localLibraryLoadedRef
 * @property {(next: Track[]) => boolean | void} persistLocalLibrary
 * @property {(toast: ToastMessage) => void} setToast
 * @property {(tracks: Track[]) => void} appendToQueue
 */

/** @param {DownloadsDomainArgs} args */
export default function useDownloadsDomain({
  audioQuality,
  localLibraryRef,
  localLibraryLoadedRef,
  persistLocalLibrary,
  setToast,
  appendToQueue,
}) {
  const downloads = useDownloads({
    audioQuality,
    localLibraryRef,
    localLibraryLoadedRef,
    persistLocalLibrary,
    setToast,
    appendToQueue,
  })

  const downloadContextValue = useDownloadContextValue({
    downloads: downloads.downloads,
    downloadsLoading: downloads.downloadsLoading,
    downloadTasks: downloads.downloadTasks,
    downloadTrack: downloads.downloadTrack,
    downloadTracks: downloads.downloadTracks,
    cancelDownload: downloads.cancelDownload,
    refreshDownloads: downloads.refreshDownloads,
    downloadsTracks: downloads.downloadsTracks,
  })

  return {
    downloads: downloads.downloads,
    downloadsLoading: downloads.downloadsLoading,
    refreshDownloads: downloads.refreshDownloads,
    downloading: downloads.downloading,
    downloadProgress: downloads.downloadProgress,
    downloadTasks: downloads.downloadTasks,
    downloadTrack: downloads.downloadTrack,
    downloadTracks: downloads.downloadTracks,
    cancelDownload: downloads.cancelDownload,
    downloadsTracks: downloads.downloadsTracks,
    downloadErr: downloads.downloadErr,
    retryDownload: downloads.retryDownload,
    downloadContextValue,
  }
}
