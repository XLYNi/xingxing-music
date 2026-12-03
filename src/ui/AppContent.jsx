/**
 * 页面路由层。
 *
 * 把导航到页面的映射、页面级 memo 与错误边界从 App 组合根移出；
 * 页面仍通过 Context 取数，不接收业务 props。
 */
import { memo } from 'react'
import ErrorBoundary from './ErrorBoundary.jsx'
import AccountPage from '../pages/AccountPage.jsx'
import LibraryPage from '../pages/LibraryPage.jsx'
import PlaylistPage from '../pages/PlaylistPage.jsx'
import QueuePage from '../pages/QueuePage.jsx'
import HistoryPage from '../pages/HistoryPage.jsx'
import DownloadsPage from '../pages/DownloadsPage.jsx'
import SettingsPage from '../pages/SettingsPage.jsx'
import SearchPage from '../pages/SearchPage.jsx'
import SourcePage from '../pages/SourcePage.jsx'

// memo 之后，App 因播放进度等状态重渲染时，未订阅对应 Context 的页面不会跟着重渲染。
const PAGE_BY_NAV = {
  account: memo(AccountPage),
  library: memo(LibraryPage),
  playlist: memo(PlaylistPage),
  queue: memo(QueuePage),
  history: memo(HistoryPage),
  downloads: memo(DownloadsPage),
  settings: memo(SettingsPage),
  all: memo(SearchPage),
  lx: memo(SourcePage),
  qq: memo(SourcePage),
  netease: memo(SourcePage),
  qishui: memo(SourcePage),
}

export default function AppContent(/** @type {{ nav: string }} */ { nav }) {
  // 导航用组件表，避免长 else-if 链；未知 nav 回落到账号页。
  const Page =
    /** @type {Record<string, import('react').ElementType>} */ (PAGE_BY_NAV)[nav] || PAGE_BY_NAV.account
  // 页面级边界：某页数据形状坏了只崩这一页，侧栏/播放条/其他页仍可用。
  return (
    <ErrorBoundary key={nav} compact>
      <Page />
    </ErrorBoundary>
  )
}
