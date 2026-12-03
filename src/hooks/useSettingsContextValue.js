/*
 * SettingsContext 的值构造：音质、播放、下载、系统、音源、快捷键、
 * 歌词与桌面歌词偏好。
 *
 * 设置项只在对应偏好变化时更新；独立成层后，改播放设置不会带着
 * 账号、历史、搜索和资料库页面一起重渲染。
 */
import { useMemo } from 'react'

/**
 * @typedef {{
 *   audioQuality: any,
 *   changeAudioQualityNow: (source: string, value: any) => Promise<any>,
 *   changeDownloadPrefs: (value: any) => Promise<any>,
 *   changeLibraryWatch: (value: any) => Promise<any>,
 *   changeLyricsPrefs: (value: any) => Promise<any>,
 *   changeMediaKeys: (value: any) => Promise<any>,
 *   changePlaybackPrefs: (value: any) => Promise<any>,
 *   changeShortcuts: (value: any) => Promise<any>,
 *   changeSourcePrefs: (value: any) => Promise<any>,
 *   changeSystemPrefs: (value: any) => Promise<any>,
 *   desktopLyrics: any,
 *   downloadPrefs: any,
 *   libraryWatch: any,
 *   lyricOffset: number,
 *   lyricsPrefs: any,
 *   mediaKeys: boolean,
 *   playbackPrefs: any,
 *   shortcutsPrefs: any,
 *   sourcePrefs: any,
 *   systemPrefs: any,
 *   setLyricOffset: (value: number) => void,
 *   toggleDesktopLyrics: (show: boolean) => void,
 * }} SettingsContextValueArgs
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
