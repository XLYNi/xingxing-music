/*
 * 页面依赖按「播放状态 / 播放动作 / 歌词 / 资料库 / 下载 / 最近播放 / 搜索 / 发现 / 导航 / 设置 / 外观 / 账号 / 应用动作」十三个边界注入。App 只负责组装这些值，
 * 页面用 hook 按需读取，不再经过 buildPageProps 的单页 prop 切片。下载进度、播放历史、搜索输入、发现流、导航、设置与外观各自成层后，
 * 高频写入不会再带着资料库、歌单和其他页面一起重渲染。
 */
import { createContext, useContext } from 'react'

export const PlayerStateContext = createContext(null)
export const PlayerActionsContext = createContext(null)
export const LyricsContext = createContext(null)
export const LibraryContext = createContext(null)
export const DownloadContext = createContext(null)
export const HistoryContext = createContext(null)
export const SearchContext = createContext(null)
export const ExploreContext = createContext(null)
export const NavigationContext = createContext(null)
export const SettingsContext = createContext(null)
export const AppearanceContext = createContext(null)
export const AccountContext = createContext(null)
export const AppActionsContext = createContext(null)

/** @param {any} context @param {string} name */
function useRequiredContext(context, name) {
  const value = useContext(context)
  if (!value) throw new Error(`${name} 只能在 App 的页面树内使用`)
  return value
}

export const usePlayerState = () => useRequiredContext(PlayerStateContext, 'PlayerStateContext')
export const usePlayerActions = () => useRequiredContext(PlayerActionsContext, 'PlayerActionsContext')
export const useLyricsIndex = () => useRequiredContext(LyricsContext, 'LyricsContext')
export const useLibrary = () => useRequiredContext(LibraryContext, 'LibraryContext')
export const useDownload = () => useRequiredContext(DownloadContext, 'DownloadContext')
export const useHistory = () => useRequiredContext(HistoryContext, 'HistoryContext')
export const useSearch = () => useRequiredContext(SearchContext, 'SearchContext')
export const useExplore = () => useRequiredContext(ExploreContext, 'ExploreContext')
export const useNavigation = () => useRequiredContext(NavigationContext, 'NavigationContext')
export const useSettings = () => useRequiredContext(SettingsContext, 'SettingsContext')
export const useAppearance = () => useRequiredContext(AppearanceContext, 'AppearanceContext')
export const useAccount = () => useRequiredContext(AccountContext, 'AccountContext')
export const useAppActions = () => useRequiredContext(AppActionsContext, 'AppActionsContext')
