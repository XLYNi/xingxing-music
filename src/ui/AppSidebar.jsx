/**
 * 侧栏组装层。
 *
 * 把 App 的搜索、导航、拖拽、歌单与错误状态分组后交给 Sidebar，
 * 避免组合根继续展开二十多个平铺 props；不产生额外 DOM。
 */
import Sidebar from '../components/Sidebar.jsx'

/**
 * @typedef {import('react').ComponentProps<typeof Sidebar>} SidebarProps
 * @typedef {Object} AppSidebarProps
 * @property {{ navLift: SidebarProps['navLift'], onToast: SidebarProps['setToast'] }} chrome
 * @property {{ keyword: SidebarProps['keyword'], setKeyword: SidebarProps['setKeyword'], onSearch: SidebarProps['handleGlobalSearch'], onClear: SidebarProps['clearGlobalSearch'], searching: SidebarProps['searching'], inputRef: SidebarProps['searchInputRef'] }} search
 * @property {{ nav: SidebarProps['nav'], view: SidebarProps['view'], selectNav: SidebarProps['selectNav'] }} navigation
 * @property {{ trackRef: SidebarProps['dragTrackRef'], onDrop: SidebarProps['dropOnQueue'], indexRef: SidebarProps['dragIndexRef'] }} drag
 * @property {{ items: SidebarProps['myPlaylists'], onAddToPlaylist: SidebarProps['setAddToPlaylistFor'] }} playlists
 * @property {{ statuses: SidebarProps['statuses'], toast: SidebarProps['toast'], playErr: SidebarProps['playErr'], onRetryPlay: SidebarProps['retryPlay'], downloadErr: SidebarProps['downloadErr'], onRetryDownload: SidebarProps['retryDownload'] }} status
 */

/** @param {AppSidebarProps} props */
export default function AppSidebar({ chrome, search, navigation, drag, playlists, status }) {
  return (
    <Sidebar
      navLift={chrome.navLift}
      setToast={chrome.onToast}
      keyword={search.keyword}
      setKeyword={search.setKeyword}
      handleGlobalSearch={search.onSearch}
      clearGlobalSearch={search.onClear}
      searching={search.searching}
      searchInputRef={search.inputRef}
      nav={navigation.nav}
      view={navigation.view}
      selectNav={navigation.selectNav}
      dragTrackRef={drag.trackRef}
      dropOnQueue={drag.onDrop}
      dragIndexRef={drag.indexRef}
      myPlaylists={playlists.items}
      setAddToPlaylistFor={playlists.onAddToPlaylist}
      statuses={status.statuses}
      toast={status.toast}
      playErr={status.playErr}
      retryPlay={status.onRetryPlay}
      downloadErr={status.downloadErr}
      retryDownload={status.onRetryDownload}
    />
  )
}
