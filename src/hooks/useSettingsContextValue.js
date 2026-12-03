/*
 * SettingsContext 的值构造：音质、播放、下载、系统、音源、快捷键、
 * 歌词与桌面歌词偏好。
 *
 * 设置项只在对应偏好变化时更新；独立成层后，改播放设置不会带着
 * 账号、历史、搜索和资料库页面一起重渲染。
 */
import { useMemo } from 'react'

/**
 * @typedef {Object} SettingsContextValueArgs
 * @property {import('../lib/audioQuality.ts').AudioQualityBySource} audioQuality
 * @property {(source: string, value: string) => Promise<import('../types/settings').SettingsSaveResult | void>} changeAudioQualityNow
 * @property {(value: Partial<import('../types/settings').DownloadPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} changeDownloadPrefs
 * @property {(folders: string[]) => Promise<import('../types/settings').SettingsSaveResult>} changeLibraryWatch
 * @property {(value: Partial<import('../types/settings').LyricsPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} changeLyricsPrefs
 * @property {(on: boolean) => Promise<import('../types/settings').SettingsSaveResult>} changeMediaKeys
 * @property {(value: Partial<import('../types/settings').PlaybackPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} changePlaybackPrefs
 * @property {(value: Record<string, string>) => Promise<import('../types/settings').SettingsSaveResult>} changeShortcuts
 * @property {(value: import('../types/settings').SourcePrefs) => Promise<import('../types/settings').SettingsSaveResult>} changeSourcePrefs
 * @property {(value: Partial<import('../types/settings').SystemPrefs>) => Promise<import('../types/settings').SettingsSaveResult>} changeSystemPrefs
 * @property {boolean} desktopLyrics
 * @property {import('../types/settings').DownloadPrefs} downloadPrefs
 * @property {import('../types/settings').LibraryWatch} libraryWatch
 * @property {number} lyricOffset
 * @property {import('../types/settings').LyricsPrefs} lyricsPrefs
 * @property {boolean} mediaKeys
 * @property {import('../types/settings').PlaybackPrefs} playbackPrefs
 * @property {Record<string, string>} shortcutsPrefs
 * @property {import('../types/settings').SourcePrefs} sourcePrefs
 * @property {import('../types/settings').SystemPrefs} systemPrefs
 * @property {(value: number) => void} setLyricOffset
 * @property {(show: boolean) => void} toggleDesktopLyrics
 */

/** @param {SettingsContextValueArgs} args */
export default function useSettingsContextValue({
  audioQuality,
  changeAudioQualityNow,
  changeDownloadPrefs,
  changeLibraryWatch,
  changeLyricsPrefs,
  changeMediaKeys,
  changePlaybackPrefs,
  changeShortcuts,
  changeSourcePrefs,
  changeSystemPrefs,
  desktopLyrics,
  downloadPrefs,
  libraryWatch,
  lyricOffset,
  lyricsPrefs,
  mediaKeys,
  playbackPrefs,
  shortcutsPrefs,
  sourcePrefs,
  systemPrefs,
  setLyricOffset,
  toggleDesktopLyrics,
}) {
  return useMemo(
    () => ({
      audioQuality,
      changeAudioQuality: changeAudioQualityNow,
      changeDownloadPrefs,
      changeLibraryWatch,
      changeLyricsPrefs,
      changeMediaKeys,
      changePlaybackPrefs,
      changeShortcuts,
      changeSourcePrefs,
      changeSystemPrefs,
      desktopLyrics,
      downloadPrefs,
      libraryWatch,
      lyricOffset,
      lyricsPrefs,
      mediaKeys,
      playbackPrefs,
      shortcutsPrefs,
      sourcePrefs,
      systemPrefs,
      setLyricOffset,
      toggleDesktopLyrics,
    }),
    [
      audioQuality,
      changeAudioQualityNow,
      changeDownloadPrefs,
      changeLibraryWatch,
      changeLyricsPrefs,
      changeMediaKeys,
      changePlaybackPrefs,
      changeShortcuts,
      changeSourcePrefs,
      changeSystemPrefs,
      desktopLyrics,
      downloadPrefs,
      libraryWatch,
      lyricOffset,
      lyricsPrefs,
      mediaKeys,
      playbackPrefs,
      shortcutsPrefs,
      sourcePrefs,
      systemPrefs,
      setLyricOffset,
      toggleDesktopLyrics,
    ],
  )
}
