import type useAccountContextValue from '../hooks/useAccountContextValue.js'
import type useAppActionsValue from '../hooks/useAppActionsValue.js'
import type useAppearanceContextValue from '../hooks/useAppearanceContextValue.js'
import type useDiscoverDomain from '../hooks/useDiscoverDomain.js'
import type useDownloadsDomain from '../hooks/useDownloadsDomain.js'
import type useLibraryContextValue from '../hooks/useLibraryContextValue.js'
import type useLibraryDomain from '../hooks/useLibraryDomain.js'
import type useNavigationContextValue from '../hooks/useNavigationContextValue.js'
import type usePlaybackHistory from '../hooks/usePlaybackHistory.js'
import type usePlayerActionsContextValue from '../hooks/usePlayerActionsContextValue.js'
import type usePlayerStateContextValue from '../hooks/usePlayerStateContextValue.js'
import type useQueueContextValue from '../hooks/useQueueContextValue.js'
import type useQueueSelectionContextValue from '../hooks/useQueueSelectionContextValue.js'
import type useSearchDomain from '../hooks/useSearchDomain.js'
import type useSettingsContextValue from '../hooks/useSettingsContextValue.js'

export type AccountValue = ReturnType<typeof useAccountContextValue>
export type AppActionsValue = ReturnType<typeof useAppActionsValue>
export type AppearanceValue = ReturnType<typeof useAppearanceContextValue>
export type DownloadValue = ReturnType<typeof useDownloadsDomain>['downloadContextValue']
export type ExploreValue = ReturnType<typeof useDiscoverDomain>['exploreContextValue']
export type HistoryValue = ReturnType<typeof usePlaybackHistory>['historyContextValue']
export type LibraryValue = ReturnType<typeof useLibraryContextValue>
export type LikedValue = ReturnType<typeof useLibraryDomain>['likedContextValue']
export type NavigationValue = ReturnType<typeof useNavigationContextValue>
export type PlayerActionsValue = ReturnType<typeof usePlayerActionsContextValue>
export type PlayerStateValue = ReturnType<typeof usePlayerStateContextValue>
export type QueueValue = ReturnType<typeof useQueueContextValue>
export type QueueSelectionValue = ReturnType<typeof useQueueSelectionContextValue>
export type SearchValue = ReturnType<typeof useSearchDomain>['searchContextValue']
export type SettingsValue = ReturnType<typeof useSettingsContextValue>

export interface LyricsValue {
  currentLyricIndex: number
  lyrics: Array<{ time: number; end?: number; text: string; trans?: string; chars?: unknown[] }>
  lyricOffset: number
  lyricOverride: { key: string; lines: unknown[]; label?: string } | null
  lyricRef: import('react').RefObject<HTMLDivElement | null>
}
