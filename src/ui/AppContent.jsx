/**
 * 页面路由层。
 *
 * 把导航到页面的映射、页面级 memo 与错误边界从 App 组合根移出；
 * 页面仍通过 Context 取数，不接收业务 props。
 *
 * 首屏只静态加载默认的本地曲库页；其余页面在首帧后空闲时预取，
 * 首次切换仍走已缓存的动态 import，因此用户可见行为不变，只是把
 * 大页面代码从启动关键路径挪到空闲时间。
 */
import { lazy, memo, Suspense } from 'react'
import ErrorBoundary from './ErrorBoundary.jsx'
import LibraryPage from '../pages/LibraryPage.jsx'

const PAGE_LOADERS = {
  account: () => import('../pages/AccountPage.jsx'),
  playlist: () => import('../pages/PlaylistPage.jsx'),
  queue: () => import('../pages/QueuePage.jsx'),
  history: () => import('../pages/HistoryPage.jsx'),
  downloads: () => import('../pages/DownloadsPage.jsx'),
  settings: () => import('../pages/SettingsPage.jsx'),
  all: () => import('../pages/SearchPage.jsx'),
  source: () => import('../pages/SourcePage.jsx'),
}

const AccountPage = lazy(PAGE_LOADERS.account)
const PlaylistPage = lazy(PAGE_LOADERS.playlist)
const QueuePage = lazy(PAGE_LOADERS.queue)
const HistoryPage = lazy(PAGE_LOADERS.history)
const DownloadsPage = lazy(PAGE_LOADERS.downloads)
const SettingsPage = lazy(PAGE_LOADERS.settings)
const SearchPage = lazy(PAGE_LOADERS.all)
const SourcePage = lazy(PAGE_LOADERS.source)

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

let pagesPrefetched = false
function prefetchPages() {
  if (pagesPrefetched) return
  pagesPrefetched = true
  for (const load of Object.values(PAGE_LOADERS)) {
    // 预取失败不抢占页面级 ErrorBoundary；真正切页时错误仍会冒到该页边界。
    void load().catch(() => {})
  }
}
if (typeof window !== 'undefined') {
  const idle = window.requestIdleCallback
  if (typeof idle === 'function') idle.call(window, prefetchPages, { timeout: 2000 })
  else setTimeout(prefetchPages, 1200)
}

export default function AppContent(/** @type {{ nav: string }} */ { nav }) {
  // 导航用组件表，避免长 else-if 链；未知 nav 回落到账号页。
  const Page =
    /** @type {Record<string, import('react').ElementType>} */ (PAGE_BY_NAV)[nav] || PAGE_BY_NAV.account
  // 页面级边界：某页数据形状坏了只崩这一页，侧栏/播放条/其他页仍可用。
  return (
    <ErrorBoundary key={nav} compact>
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    </ErrorBoundary>
  )
}
