/**
 * 应用视图外壳：Provider 嵌套、AppFrame、播放区与全局浮层的唯一渲染处。
 *
 * App 只传已经算好的 Context 值与分组 props；这里不订阅数据、不发请求，
 * 因此拆文件不会改变 Provider 顺序、DOM 兄弟顺序或 CSS 选择器。
 */
import { memo, Suspense } from 'react'
import AppFrame from './AppFrame.jsx'
import PlaybackArea from './PlaybackArea.jsx'
import AppOverlays from './AppOverlays.jsx'
import AppSidebar from './AppSidebar.jsx'
import AppContent from './AppContent.jsx'
import { LikedContext } from './LikedContext.jsx'
import {
  PlayerStateContext,
  PlayerActionsContext,
  QueueContext,
  QueueSelectionContext,
  LyricsContext,
  LibraryContext,
  DownloadContext,
  HistoryContext,
  SearchContext,
  ExploreContext,
  NavigationContext,
  SettingsContext,
  AppearanceContext,
  AccountContext,
  AppActionsContext,
} from './AppContexts.jsx'
import { LoginDialog, StagePage } from './lazyLayers.js'
import { PLATFORM, SOURCE_NAME, onImgError } from '../lib/trackUtils.js'

// 全屏播放页不参与导航路由，只由舞台层按 view 挂载；memo 避免播放进度重渲染整页。
const StagePageMemo = memo(StagePage)

/** @typedef {import('react').ComponentProps<typeof PlaybackArea>} PlaybackAreaProps */
/** @typedef {Omit<import('react').ComponentProps<typeof LoginDialog>, 'platforms'> & { show: boolean }} LoginGroup */

/**
 * @typedef {Object} PlaybackGroup
 * @property {Omit<NonNullable<PlaybackAreaProps['stage']>, 'children'>} stage
 * @property {NonNullable<PlaybackAreaProps['playerBar']>} playerBar
 * @property {LoginGroup} login
 * @property {NonNullable<PlaybackAreaProps['settings']>} settings
 */

/**
 * 组合层 props：各 Context 值由 App 计算后原样透传，这里只负责 Provider 顺序与布局。
 * @typedef {Object} AppShellProps
 * @property {import('../types/contexts').LikedValue} liked
 * @property {import('../types/contexts').AppActionsValue} appActions
 * @property {import('../types/contexts').PlayerStateValue} playerState
 * @property {import('../types/contexts').PlayerActionsValue} playerActions
 * @property {import('../types/contexts').QueueValue} queue
 * @property {import('../types/contexts').QueueSelectionValue} queueSelection
 * @property {import('../types/contexts').LyricsValue} lyrics
 * @property {import('../types/contexts').LibraryValue} library
 * @property {import('../types/contexts').DownloadValue} download
 * @property {import('../types/contexts').HistoryValue} history
 * @property {import('../types/contexts').SearchValue} search
 * @property {import('../types/contexts').ExploreValue} explore
 * @property {import('../types/contexts').NavigationValue} navigation
 * @property {import('../types/contexts').SettingsValue} settings
 * @property {import('../types/contexts').AppearanceValue} appearance
 * @property {import('../types/contexts').AccountValue} account
 * @property {Pick<import('react').ComponentProps<typeof AppFrame>, 'isMaximized' | 'theme' | 'contentClassName' | 'contentRef'>} frame
 * @property {import('react').ComponentProps<typeof AppSidebar>} sidebar
 * @property {PlaybackGroup} playback
 * @property {Omit<import('react').ComponentProps<typeof AppOverlays>, 'audio'>} overlays
 * @property {import('react').ComponentProps<typeof AppOverlays>['audio']} audio
 */

/** @param {AppShellProps} props */
export default function AppShell({
  liked,
  appActions,
  playerState,
  playerActions,
  queue,
  queueSelection,
  lyrics,
  library,
  download,
  history,
  search,
  explore,
  navigation,
  settings,
  appearance,
  account,
  frame,
  sidebar,
  playback,
  overlays,
  audio,
}) {
  const stage = {
    ...playback.stage,
    children: playback.stage?.open ? (
      <Suspense fallback={null}>
        <StagePageMemo />
      </Suspense>
    ) : null,
  }
  const loginDialog = playback.login?.show ? (
    <Suspense fallback={null}>
      <LoginDialog
        loginRef={playback.login.loginRef}
        closeLogin={playback.login.closeLogin}
        loginPlatform={playback.login.loginPlatform}
        qrimg={playback.login.qrimg}
        qrStatus={playback.login.qrStatus}
        qrMsg={playback.login.qrMsg}
        startLogin={playback.login.startLogin}
        platforms={PLATFORM}
      />
    </Suspense>
  ) : null
  const playerBar = {
    ...playback.playerBar,
    track: { ...playback.playerBar.track, onImgError },
  }

  return (
    <LikedContext.Provider value={liked}>
      <AppActionsContext.Provider value={appActions}>
        <PlayerStateContext.Provider value={playerState}>
          <PlayerActionsContext.Provider value={playerActions}>
            <QueueContext.Provider value={queue}>
              <QueueSelectionContext.Provider value={queueSelection}>
                <LyricsContext.Provider value={lyrics}>
                  <LibraryContext.Provider value={library}>
                    <DownloadContext.Provider value={download}>
                      <HistoryContext.Provider value={history}>
                        <SearchContext.Provider value={search}>
                          <ExploreContext.Provider value={explore}>
                            <NavigationContext.Provider value={navigation}>
                              <SettingsContext.Provider value={settings}>
                                <AppearanceContext.Provider value={appearance}>
                                  <AccountContext.Provider value={account}>
                                    <AppFrame
                                      isMaximized={frame.isMaximized}
                                      theme={frame.theme}
                                      contentClassName={frame.contentClassName}
                                      contentRef={frame.contentRef}
                                      sidebar={<AppSidebar {...sidebar} />}
                                      content={<AppContent nav={navigation.nav} />}
                                    >
                                      <PlaybackArea
                                        stage={stage}
                                        playerBar={playerBar}
                                        loginDialog={loginDialog}
                                        settings={playback.settings}
                                      />

                                      <AppOverlays
                                        liveWall={overlays.liveWall}
                                        shortcuts={overlays.shortcuts}
                                        lyricDialog={{
                                          ...overlays.lyricDialog,
                                          sourceName: SOURCE_NAME,
                                        }}
                                        playlistDialogs={overlays.playlistDialogs}
                                        contextMenu={overlays.contextMenu}
                                        audio={audio}
                                      />
                                    </AppFrame>
                                  </AccountContext.Provider>
                                </AppearanceContext.Provider>
                              </SettingsContext.Provider>
                            </NavigationContext.Provider>
                          </ExploreContext.Provider>
                        </SearchContext.Provider>
                      </HistoryContext.Provider>
                    </DownloadContext.Provider>
                  </LibraryContext.Provider>
                </LyricsContext.Provider>
              </QueueSelectionContext.Provider>
            </QueueContext.Provider>
          </PlayerActionsContext.Provider>
        </PlayerStateContext.Provider>
      </AppActionsContext.Provider>
    </LikedContext.Provider>
  )
}
