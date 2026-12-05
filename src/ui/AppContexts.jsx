/*
 * 页面依赖按「播放状态 / 播放动作 / 歌词 / 资料库 / 下载 / 最近播放 / 搜索 / 发现 / 导航 / 设置 / 外观 / 账号 / 应用动作」十三个边界注入。App 只负责组装这些值，
 * 页面用 hook 按需读取，不再经过 buildPageProps 的单页 prop 切片。下载进度、播放历史、搜索输入、发现流、导航、设置与外观各自成层后，
 * 高频写入不会再带着资料库、歌单和其他页面一起重渲染。
 */
import { createContext, useContext } from 'react'

/** @type {import('react').Context<import('../types/contexts').PlayerStateValue | null>} */
export const PlayerStateContext = createContext(
  /** @type {import('../types/contexts').PlayerStateValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').PlayerActionsValue | null>} */
export const PlayerActionsContext = createContext(
  /** @type {import('../types/contexts').PlayerActionsValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').QueueValue | null>} */
export const QueueContext = createContext(/** @type {import('../types/contexts').QueueValue | null} */ (null))
/** @type {import('react').Context<import('../types/contexts').QueueSelectionValue | null>} */
export const QueueSelectionContext = createContext(
  /** @type {import('../types/contexts').QueueSelectionValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').LyricsValue | null>} */
export const LyricsContext = createContext(
  /** @type {import('../types/contexts').LyricsValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').LibraryValue | null>} */
export const LibraryContext = createContext(
  /** @type {import('../types/contexts').LibraryValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').DownloadValue | null>} */
export const DownloadContext = createContext(
  /** @type {import('../types/contexts').DownloadValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').HistoryValue | null>} */
export const HistoryContext = createContext(
  /** @type {import('../types/contexts').HistoryValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').SearchValue | null>} */
export const SearchContext = createContext(
  /** @type {import('../types/contexts').SearchValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').ExploreValue | null>} */
export const ExploreContext = createContext(
  /** @type {import('../types/contexts').ExploreValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').NavigationValue | null>} */
export const NavigationContext = createContext(
  /** @type {import('../types/contexts').NavigationValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').SettingsValue | null>} */
export const SettingsContext = createContext(
  /** @type {import('../types/contexts').SettingsValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').AppearanceValue | null>} */
export const AppearanceContext = createContext(
  /** @type {import('../types/contexts').AppearanceValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').AccountValue | null>} */
export const AccountContext = createContext(
  /** @type {import('../types/contexts').AccountValue | null} */ (null),
)
/** @type {import('react').Context<import('../types/contexts').AppActionsValue | null>} */
export const AppActionsContext = createContext(
  /** @type {import('../types/contexts').AppActionsValue | null} */ (null),
)

/**
 * @template T
 * @param {import('react').Context<T | null>} context
 * @param {string} name
 * @returns {T}
 */
function useRequiredContext(context, name) {
  const value = useContext(context)
  if (!value) throw new Error(`${name} 只能在 App 的页面树内使用`)
  return value
}

export const usePlayerState = () => useRequiredContext(PlayerStateContext, 'PlayerStateContext')
export const usePlayerActions = () => useRequiredContext(PlayerActionsContext, 'PlayerActionsContext')
export const useQueue = () => useRequiredContext(QueueContext, 'QueueContext')
export const useQueueSelection = () => useRequiredContext(QueueSelectionContext, 'QueueSelectionContext')
export const useLyricsContext = () => useRequiredContext(LyricsContext, 'LyricsContext')
// 历史名字保留：原先只有 currentLyricIndex，现在返回整份歌词展示态。
export const useLyricsIndex = useLyricsContext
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
