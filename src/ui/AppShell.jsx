/**
 * 应用视图外壳：Provider 嵌套、AppFrame、播放区与全局浮层的唯一渲染处。
 *
 * App 只传已经算好的 Context 值与分组 props；这里不订阅数据、不发请求，
 * 因此拆文件不会改变 Provider 顺序、DOM 兄弟顺序或 CSS 选择器。
 */
import { memo } from 'react'
import AppFrame from './AppFrame.jsx'
import PlaybackArea from './PlaybackArea.jsx'
import AppOverlays from './AppOverlays.jsx'
import AppSidebar from './AppSidebar.jsx'
import AppContent from './AppContent.jsx'
import { LikedContext } from './LikedContext.jsx'
import {
  PlayerStateContext,
  PlayerActionsContext,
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
import { LoginDialog } from '../components/Dialogs.jsx'
import { PLATFORM, SOURCE_NAME, onImgError } from '../lib/trackUtils.js'
import StagePage from '../pages/StagePage.jsx'

// 全屏播放页不参与导航路由，只由舞台层按 view 挂载；memo 避免播放进度重渲染整页。
const StagePageMemo = memo(StagePage)

/**
 * 组合层 props：各 Context 值由 App 计算后原样透传，这里只负责 Provider 顺序与布局。
 * @typedef {Object} AppShellProps
 * @property {any} liked
 * @property {any} appActions
 * @property {any} playerState
 * @property {any} playerActions
 * @property {any} lyrics
 * @property {any} library
 * @property {any} download
 * @property {any} history
 * @property {any} search
 * @property {any} explore
 * @property {any} navigation
 * @property {any} settings
 * @property {any} appearance
 * @property {any} account
 * @property {{ isMaximized: boolean, theme: string, contentClassName?: string, contentRef: any }} frame
 * @property {any} sidebar
 * @property {any} playback
 * @property {any} overlays
 * @property {{ epoch: number, audioRef: any }} audio
 */

/** @param {AppShellProps} props */
export default function AppShell({
  liked,
  appActions,
  playerState,
  playerActions,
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
    children: playback.stage?.open ? <StagePageMemo /> : null,
  }
  const loginDialog = playback.login?.show ? (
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
          </PlayerActionsContext.Provider>
        </PlayerStateContext.Provider>
      </AppActionsContext.Provider>
    </LikedContext.Provider>
  )
}
