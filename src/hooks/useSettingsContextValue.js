/*
 * SettingsContext 的值构造：音质、播放、下载、系统、音源、快捷键、
 * 歌词与桌面歌词偏好。
 *
 * 设置项只在对应偏好变化时更新；独立成层后，改播放设置不会带着
 * 账号、历史、搜索和资料库页面一起重渲染。
 */
import { useMemo } from 'react'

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
