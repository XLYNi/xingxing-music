/*
 * 桌面歌词浮窗推送
 *
 * 只在歌词/索引/播放态变化时推送。浮窗不显示整条进度条，currentTime 的 4 Hz
 * 变化不触发整份歌词 IPC；逐行填色走单独的轻量 progress 包，避免把 lines 数组反复序列化。
 */
import { useEffect } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { getTime } from '../lib/timeStore.ts'

/** @typedef {{ time: number, end?: number, text: string, trans?: string, chars?: unknown[] | null }} DesktopLyricLine */

/** @param {{ desktopLyrics: boolean, lyrics: DesktopLyricLine[], lyricsLoading?: boolean, currentLyricIndex: number, current: import('../types/models').Track | null, isPlaying: boolean, lyricOffset: number }} args */
export default function useDesktopLyricsPush({
  desktopLyrics,
  lyrics,
  lyricsLoading = false,
  currentLyricIndex,
  current,
  isPlaying,
  lyricOffset,
}) {
  // 桌面歌词浮窗：只在歌词/索引/播放态变化时推送。
  // 浮窗不显示整条进度条，currentTime 每 250ms 变化不触发整份歌词 IPC，逐行填色走单独的轻量 progress 包，避免把 lines 数组反复序列化。
  useEffect(() => {
    if (!desktopLyrics) return
    ElectronAPI()?.desktopLyricsUpdate?.({
      lines: lyrics.map((l) => ({
        text: l.text,
        trans: l.trans || '',
        time: l.time,
        end: l.end || null,
        chars: l.chars || null,
      })),
      index: currentLyricIndex,
      // 新行首次上屏时也带一个绝对歌词时间，逐字填色不用等到下一个 4 Hz 进度包
      time: getTime() + lyricOffset,
      // chars 的 start 是原始音频时间；桌面端用 time 做钟摆时要先剔掉这个偏移
      offset: lyricOffset,
      title: current?.title || '尚未播放',
      artist: current?.artist || '选择一首音乐开始',
      playing: isPlaying,
      // 切歌清空到新歌词返回之间，lines 是空但语义是「正在加载」；
      // 浮窗据此显示加载文案，而不是「暂无歌词」。
      loading: !!lyricsLoading,
      // 浮窗不跟随应用主题：桌面歌词是独立内容层，配色由窗内 palette 决定，
      // 混用应用浅/深色会让同一句歌词在两个主题下判读差异过大。
    })
  }, [desktopLyrics, lyrics, lyricsLoading, currentLyricIndex, current, isPlaying, lyricOffset])
}
