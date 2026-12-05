# 星星Music Context 拆分影响面与迁移顺序

> 状态：Phase 1–3、Phase 5（`NavigationContext`）、Phase 6（`SettingsContext`）、Phase 7（`AppearanceContext` + `AccountContext`，删除 `UIContext`）与 Phase 8（`PlayerStateContext` + `PlayerActionsContext`）已实施并通过质量门；Phase 4 的 `LibraryContext` 已在 Phase 3 收敛为 16 键；A-2（App 组装根下沉）与 A-3（起播引擎拆分）已收口。
>
> 完成态键数：`PlayerState 4 / PlayerActions 29 / Queue 1 / QueueSelection 5 / Library 16 / Download 8 / History 3 / Search 21 / Explore 11 / Navigation 4 / Settings 22 / Appearance 17 / Account 3 / AppActions 4`，另有 `Lyrics 5 / Liked 2`，共 16 个 Provider；质量门为 Node 344 + UI 68（30 个文件），构建入口约 446.65 kB。
>
> 目标：在不改变行为的前提下，把「高频变化」从「低频消费者」身上拆开，降低搜索输入、下载进度、播放状态对无关页面的重渲染。
>
> 不在本计划内：`play` 事务化、音源 adapter 合约、提交/打包/发布；App 行数压缩作为后续架构收敛单独记录。

## 0. 执行后现状（2026-12-03）

- `src/App.jsx` 从 1679 行降到约 336 行；Provider 嵌套、AppFrame、播放区与浮层已移到 `src/ui/AppShell.jsx`（171 行），续播/内核/音频事件/EQ/系统媒体已收口到 `src/hooks/usePlaybackSession.js`（390 行）。播放内核从约 601 行降到 `usePlaybackKernel.js` 255 行 + `usePlaybackEngine.js` 170 行，`play` 的解析/装载/提交/回滚已分别落在 `streamResolver`、`audioLoad`、`playbackCommit`、`playbackRollback`。
- 播放条界面状态（播放/缓冲、进度、音量、静音、模式、倍速、睡眠定时、EQ、队列批量选择）统一由 `usePlaybackUiState` 持有；取流与副作用仍留在 `usePlaybackSession`，队列与当前索引仍以 `playbackStore` 为唯一来源。
- 搜索、歌词偏好、发现页、歌单弹层、资料库集合、下载域、播放历史、列表点播/右键菜单与播放会话分别下沉到 `useSearchDomain`、`useLyricsPreferences`、`useDiscoverDomain`、`usePlaylistDialogs`、`useLibraryDomain`、`useDownloadsDomain`、`usePlaybackHistory`、`useTrackContextMenu`、`usePlaybackSession`；`App.jsx` 只保留领域接线与 AppShell 分组 props。较晚一轮又把下载/音质/本地曲库动作/搜索/发现/无限流/歌词/右键菜单八个领域整体装进 `src/hooks/useAppMusicDomains.js`（218 行），App 侧收敛为一次装配调用。
- 资料库集合（本地曲库、歌单 CRUD、歌单弹层、我的喜欢派生）统一由 `useLibraryDomain` 持有；下载列表、任务机、下载入队函数与 `DownloadContext` 值统一由 `useDownloadsDomain` 持有；下载完成后的入队直接调用播放内核的 `enqueueTracks`，不再保留未接线的 ref 或直写 `playbackStore` 的兜底分支；播放历史存取、清空与 `HistoryContext` 值统一由 `usePlaybackHistory` 持有；`ExploreContext` 值随发现页数据一起由 `useDiscoverDomain` 构造；列表点播、右键菜单动作、下一首播放与菜单视口夹取由 `useTrackContextMenu` 持有，菜单动作按 `track.key` 重新定位，避免列表重排后播错/删错。
- 全局提示/错误上报、音质切换回滚与窗口最大化状态分别收口到 `useAppNotifications`、`useAudioQualitySwitch`、`useWindowMaximized`，App 不再直接挂 `window.error`/`unhandledrejection` 监听。
- 页面只订阅所需 Context：`DownloadsPage` 只取动作；`HistoryPage/LibraryPage/SearchPage` 只取 `current/isPlaying`；`QueuePage` 取队列状态与动作；`PlaylistPage` 取拖拽/播放动作；`SourcePage` 取切歌/播放全部；`StagePage` 取播放态与歌词。
- `PlayerStateContext.detailList` 已移除；`PlaylistPage/SourcePage` 的 `detailList` 改从 `LibraryContext` 取，避免播放态与资料库字段漂移。
- `playerContextKeys.js` 是 state/action 键的唯一共享清单，契约测试会同时检查生产 Provider 与测试夹具。
- 质量门：`npm run check` 全绿（Node 362、UI 68、typecheck、build）；`npm run smoke` 与 `npm run test:runtime` 均通过，后者现在会自启 Vite 与 Electron 9222，不再要求手工准备两个进程。
- `src`、`electron`、CSS 与探针/测试侧的可执行源码均无 ≥450 行文件（当前最大 449 行：`electron/store/audio-cache.cjs` 与 `electron/lx/boards.cjs`）；视觉探针拆为 helpers + 状态 A/B + 歌词四模块，播放内核测试 harness 独立。类型声明 `src/types/electronApi.d.ts`（537 行）与第三方 vendor `xinghai-music-sourcev3.2.22.js`（559 行）不计入该约定。
- 运行时与可访问性探针的两处自身缺陷已修：`did-fail-load` 不再把 ERR_ABORTED(-3) 当成“连不上开发服务器”（否则 reload 会把窗口跳成 data: 错误页、CDP 巡检失联），`runtime-regression`/`audit` 改为轮询 target 与 `document.readyState`；`checkFocusOrder` 接受 `.titlebar-controls` 作为 `.app` 之外的合法外壳焦点区。
- 检查点提交 `a4b45c8 fix: finish review follow-ups and widen type gates` 已落库（父提交 `2478277`），此后 A-2/A-3 收口提交到 `c9284ca`；下载入队收敛、渐进 `checkJs`、CSS 门槛修正、更新发布者入口与文档已一并提交；未打包、未发布；H-20 证书/签名、feed 哈希校验与 CCNET/星海再分发授权按用户要求搁置。

## 1. 基线（拆分前，历史记录）

当前工作树（未提交）：

- `src/App.jsx`：1607 行，39 个 `useState`、36 个 `useRef`。
- `PlayerContext`：41 个键，8 个消费者。
- `LibraryContext`：57 个键，8 个消费者。
- `UIContext`：53 个键，18 个消费者。
- 质量门：Node 276、UI 24，`npm run check` 全绿；`npm run smoke` 通过。
- 最近构建：`dist/assets/index-CELwq1yA.js` 约 422.01 kB。

三个 Context 的边界是「页面大类」，不是「更新频率」。这导致两个具体问题：

1. `UIContext` 把导航、主题、壁纸、全部设置、账号、toast/弹层 setter 放在同一个值里。任何导航、主题或设置变化，18 个消费者都会重新渲染；其中相当一部分只用了 `setToast` 或一个导航函数。
2. `LibraryContext` 把本地库、歌单、历史、下载、搜索、发现、落雪放在同一个值里。搜索每敲一个字、下载进度每跳一次，8 个消费者都会重新渲染，包括完全不关心搜索或下载的曲库页、歌单页。

预期收益不是减少 App 的总渲染次数，而是缩小每次状态变化的消费者范围：搜索更新只命中 1–2 个页面，下载更新只命中下载相关组件，设置更新只命中设置分区。页面已经用 `memo` 包过，Context 是当前绕过 `memo` 的主要通道，所以这个收益可以直接量出来。

`PlayerContext` 的问题不同：它主要是播放态和播放动作混在一起。`DownloadsPage` 只用了 `playAll / playFromList / shuffleAll`，却会跟着 `current / isPlaying` 一起重渲染。这个可以放到最后做，收益中等，风险低。

## 2. 目标边界

原则：**按变化频率和领域拆，不按字段数量拆。** 一次只迁一个 Context，旧 Context 在全部消费者迁完前不删。

目标 Context：

| Context             | 内容                                                                       | 变化频率                    | 主要消费者                     |
| ------------------- | -------------------------------------------------------------------------- | --------------------------- | ------------------------------ |
| `AppActionsContext` | `setToast`、`setPlaylistDialog`、`setAddToPlaylistFor`、`setShowShortcuts` | 几乎不变（全是稳定 setter） | 18 个 UI 消费者中的大多数      |
| `NavigationContext` | `nav`、`selectNav`、`focusSearch`、`setView`                               | 切页时变                    | Downloads / History / Source   |
| `SettingsContext`   | 音质、播放、下载、系统、音源、快捷键、歌词、媒体键偏好                     | 设置页操作时变              | 6 个设置分区                   |
| `AppearanceContext` | 主题、字号、液态玻璃、关闭行为、减少动效、壁纸                             | 设置页操作时变              | General / Wallpaper            |
| `AccountContext`    | `statuses`、`startLogin`、`doLogout`                                       | 登录态变化时变              | AccountPage / SourcePage       |
| `LibraryContext`    | 本地库 + 歌单                                                              | 导入、删除、歌单编辑时变    | Library / Playlist / Account   |
| `HistoryContext`    | `history`、`setHistory`、`clearPlaybackHistory`                            | 每次起播时变                | HistoryPage                    |
| `DownloadContext`   | 下载列表、任务、进度、取消、刷新                                           | 下载中高频变                | DownloadsPage / PlayAllButtons |
| `SearchContext`     | 搜索词、结果、分页、历史、错误                                             | 输入与搜索时高频变          | SearchPage / SourcePage        |
| `ExploreContext`    | 发现流、落雪热榜/主题/平台                                                 | 首屏与切平台时变            | SourcePage                     |
| `PlayerContext`     | 播放态 + 播放动作                                                          | 播放中高频变                | 8 个页面                       |
| `LyricsContext`     | 歌词索引/进度                                                              | 播放中高频变                | StagePage / 歌词层             |

说明：

- `AccountCard` 是静态组件引用，不建议继续放进 Context。AccountPage 直接 `import AccountCard`，`AccountContext` 只保留账号状态和动作。
- `clearSearchHistory` 目前在 `UIContext` 和 `LibraryContext` 重复存在。拆分后只保留在 `SearchContext`。
- `clearPlaybackHistory` 归 `HistoryContext`，不留在 UI 动作里。
- `PlayerContext` 已拆为 `PlayerStateContext` + `PlayerActionsContext`（Phase 8），不改播放语义。

## 3. 消费者影响矩阵

> 下表的“迁移后”是最终态，不是 Phase 1 的即时状态；中间阶段允许消费者同时调用旧 `useUI/useLibrary` 和新 hook，直到对应 Phase 完成。

### 3.1 UIContext（18 个消费者）

| 文件                                      | 当前解构                                                                                                                                           | 迁移后                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `pages/AccountPage.jsx`                   | `AccountCard, statuses, startLogin, doLogout, setToast`                                                                                            | `AccountContext` + `AppActions`；`AccountCard` 直接 import |
| `pages/DownloadsPage.jsx`                 | `selectNav, setToast, setView`                                                                                                                     | `Navigation` + `AppActions`                                |
| `pages/HistoryPage.jsx`                   | `focusSearch, setToast`                                                                                                                            | `Navigation` + `AppActions`                                |
| `pages/PlaylistPage.jsx`                  | `setPlaylistDialog, setToast`                                                                                                                      | `AppActions`                                               |
| `pages/QueuePage.jsx`                     | `setAddToPlaylistFor`                                                                                                                              | `AppActions`                                               |
| `pages/SourcePage.jsx`                    | `nav, startLogin, statuses, setToast`                                                                                                              | `Navigation` + `Account` + `AppActions`                    |
| `pages/settings/AboutSettings.jsx`        | `clearPlaybackHistory, clearSearchHistory, setToast`                                                                                               | `History` + `Search` + `AppActions`                        |
| `pages/settings/CacheSettings.jsx`        | `setToast`                                                                                                                                         | `AppActions`                                               |
| `pages/settings/CustomSourceSettings.jsx` | `setToast`                                                                                                                                         | `AppActions`                                               |
| `pages/settings/DownloadSettings.jsx`     | `changeDownloadPrefs, changeLibraryWatch, downloadPrefs, libraryWatch, setToast`                                                                   | `Settings` + `AppActions`                                  |
| `pages/settings/GeneralSettings.jsx`      | `changeCloseAction, changeFontScale, changeLiquidGlass, changeReduceMotion, changeTheme, closeAction, fontScale, liquidGlass, reduceMotion, theme` | `Appearance`                                               |
| `pages/settings/LyricsSettings.jsx`       | `changeLyricsPrefs, desktopLyrics, lyricOffset, lyricsPrefs, setLyricOffset, toggleDesktopLyrics`                                                  | `Settings`                                                 |
| `pages/settings/PlaybackSettings.jsx`     | `changePlaybackPrefs, playbackPrefs`                                                                                                               | `Settings`                                                 |
| `pages/settings/QualitySettings.jsx`      | `audioQuality, changeAudioQuality`                                                                                                                 | `Settings`                                                 |
| `pages/settings/SourceSettings.jsx`       | `changeSourcePrefs, setToast, sourcePrefs`                                                                                                         | `Settings` + `AppActions`                                  |
| `pages/settings/SystemSettings.jsx`       | `changeMediaKeys, changeShortcuts, changeSystemPrefs, mediaKeys, setShowShortcuts, shortcutsPrefs, setToast, systemPrefs`                          | `Settings` + `AppActions`                                  |
| `pages/settings/WallpaperSettings.jsx`    | `changeWallVeil, chooseWallPreset, openLiveWall, pickWall, resetWall, theme, wall, wallInputRef`                                                   | `Appearance`                                               |

### 3.2 LibraryContext（8 个消费者）

| 文件                            | 当前解构                                                                                                                                                                                                                                                    | 迁移后                                         |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `components/PlayAllButtons.jsx` | `downloadTracks`                                                                                                                                                                                                                                            | `Download`                                     |
| `pages/AccountPage.jsx`         | `importPlaylist`                                                                                                                                                                                                                                            | `Library`（歌单域）                            |
| `pages/DownloadsPage.jsx`       | `downloads, downloadsLoading, downloadTasks, cancelDownload, downloadsTracks, refreshDownloads, removeLocalTracksByKeys`                                                                                                                                    | `Download` + `Library`                         |
| `pages/HistoryPage.jsx`         | `history, setHistory`                                                                                                                                                                                                                                       | `History`                                      |
| `pages/LibraryPage.jsx`         | `localLibrary, dedupeLibrary, importTracks, removeFromLibrary`                                                                                                                                                                                              | `Library`                                      |
| `pages/PlaylistPage.jsx`        | `addTracksToPlaylist, deletePlaylist, detailList, myPlaylists, removeTrackFromPlaylist, removeTracksFromPlaylist, setDetailList, setPlaylistName, setPlaylistCover, importPlaylist`                                                                         | `Library`（歌单域）                            |
| `pages/SearchPage.jsx`          | `allFilter, clearSearchHistory, runSearchFromHistory, searchErr, searchHistory, searchNotice, searchRows, searchSort, searchSources, searching, searchingMore, searchHasMore, loadMoreSearch, setAllFilter, setSearchSort`                                  | `Search`                                       |
| `pages/SourcePage.jsx`          | `detailList, discover, doSearch, keyword, loadLxHot, loadLxThemes, lxHot, lxHotLoading, lxPlatform, lxThemes, lxThemesLoading, lxToplists, searchErr, searchResults, searching, setDetailList, setLxPlatform, setSearchErr, setSearchResults, setSearching` | `Library`（detailList） + `Search` + `Explore` |

### 3.3 PlayerContext（8 个消费者，可选阶段）

| 文件                      | 当前解构                                                                                                                                                                                                                                                                          | 迁移后                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `pages/DownloadsPage.jsx` | `playAll, playFromList, shuffleAll`                                                                                                                                                                                                                                               | 只订阅 `PlayerActions`                     |
| `pages/HistoryPage.jsx`   | `current, isPlaying, onTrackContext, onTrackDouble, onTrackPlay, playAll, shuffleAll, onDragStartStable, onDragEndStable`                                                                                                                                                         | `PlayerState` + `PlayerActions`            |
| `pages/LibraryPage.jsx`   | 同上                                                                                                                                                                                                                                                                              | `PlayerState` + `PlayerActions`            |
| `pages/PlaylistPage.jsx`  | `contextListsRef, current, dragIndexRef, dragListIdRef, dragTrackRef, isPlaying, onDragEndStable, onDropPlaylist, onTrackContext, onTrackDouble, onTrackPlay, playAll, shuffleAll`                                                                                                | 两者                                       |
| `pages/QueuePage.jsx`     | `clearQueue, confirmRemoveFromQueue, current, isPlaying, onDragEndStable, onDragStartStable, onDropQueue, onTrackContext, onTrackDouble, onTrackPlay, playlist, queueSelectMode, queueSelected, removeSelectedFromQueue, setQueueSelectMode, setQueueSelected, toggleQueueSelect` | 两者                                       |
| `pages/SearchPage.jsx`    | `current, isPlaying, onTrackContext, onTrackDouble, onTrackPlay, playAll, shuffleAll, onDragStartStable, onDragEndStable`                                                                                                                                                         | 两者                                       |
| `pages/SourcePage.jsx`    | `contextListsRef, current, isPlaying, nextTrack, onTrackContext, onTrackDouble, onTrackPlay, playAll, prevTrack, shuffleAll, togglePlay, onDragStartStable, onDragEndStable`                                                                                                      | 两者                                       |
| `pages/StagePage.jsx`     | `audioRef, closeStage, current, isPlaying, lyricOffset, lyricOverride, lyricRef, lyrics, meta, setCurrentTime, setLyricCandidates, setLyricMsg, setLyricSearchKw, setShowLyricDialog`                                                                                             | `PlayerState` + `PlayerActions` + `Lyrics` |

## 4. 迁移顺序

顺序按「先拆稳定动作 → 再拆高频数据 → 最后拆低频设置」排列。每一步独立可回退，不要求一次做完。

### Phase 0：基线冻结

- 记录当前 `npm run check`、`npm run smoke` 结果。
- 给当前工作区打一个补丁备份（不提交），避免 18 文件迁移中途无法整体回退。
- 保留 `test/context-contract.test.mjs` 作为字段对齐门禁。

### Phase 1：`AppActionsContext`

**为什么先做**：18 个 UI 消费者里有 12 个只需要 `setToast`、弹层 setter 或快捷键 setter；这些 setter 是稳定的，最适合先拆。拆完后，导航/主题/设置变化不会再带着这些组件重渲染。

**改动**：

- 在 `src/ui/AppContexts.jsx` 增加 `AppActionsContext` / `useAppActions`。
- 在 App 中构造稳定值：
  - `setToast`
  - `setPlaylistDialog`
  - `setAddToPlaylistFor`
  - `setShowShortcuts`
- 从 `useUiContextValue` 删除以上 4 个键。
- 18 个消费者中，凡只用这些 setter 的，改成 `useAppActions()`；同时用其他 UI 字段的，拆成两个 hook 调用。
- `clearSearchHistory` 从 UI 移到 `SearchContext` 阶段处理；`clearPlaybackHistory` 移到 `HistoryContext` 阶段处理。

**验证**：

- `npm run check`、`npm run smoke`。
- 任意 toast、歌单命名、加入歌单、快捷键弹层仍可打开/关闭。

**回退点**：恢复 `useUiContextValue` 的 4 个键，消费者改回 `useUI()`。

### Phase 2：`DownloadContext` + `HistoryContext`

**为什么先做**：下载进度和播放历史都是高频写入，而且消费者少。

**改动**：

- `DownloadContext`：`downloads`、`downloadsLoading`、`downloadTasks`、`downloadTrack`、`downloadTracks`、`cancelDownload`、`refreshDownloads`、`downloadsTracks`。
- `HistoryContext`：`history`、`setHistory`、`clearPlaybackHistory`。
- 迁移 `DownloadsPage`、`PlayAllButtons`、`HistoryPage`、`AboutSettings` 的对应字段。
- `LibraryContext` 暂时保留旧字段，避免一次改太多；消费者改完后删除。

**验证**：

- 下载一首歌，进度更新时 Library/Playlist/Search 不应重渲染（用边界测试断言）。
- 播放一首歌，HistoryPage 更新，其他 Library 消费者不重渲染。

**回退点**：两个 Context 可以独立回退。

### Phase 3：`SearchContext` + `ExploreContext`

**为什么现在做**：搜索是输入级高频，且 `SearchPage` 与 `SourcePage` 已经天然分离。

**改动**：

- `SearchContext`：20 个搜索字段 + `clearSearchHistory`。
- `ExploreContext`：11 个发现/落雪字段。
- `SearchPage` 只订阅 `Search`；`SourcePage` 订阅 `Search` + `Explore` + `Library`（仅 `detailList/setDetailList`）。
- `LibraryContext` 删除搜索/发现字段。

**验证**：

- 在搜索框连续输入，Downloads/Library/Playlist 不重渲染。
- 切换落雪平台，SearchPage 不重渲染。
- 搜索结果分页、取消、错误提示保持原行为。

**回退点**：Search/Explore 可分开回退；先回退 Explore，再回退 Search。

### Phase 4：`LibraryContext` 收敛为「本地库 + 歌单」

**改动**：

- `LibraryContext` 只保留 16 个键：本地库 6 + 歌单 10。
- 迁走 History、Download、Search、Explore 后，`LibraryContext` 不再随下载/搜索变化。
- `AccountPage` 的 `importPlaylist`、`PlaylistPage` 的 10 个歌单键、`LibraryPage` 的 4 个本地库键保持不动，只改 hook 名。
- `DownloadsPage` 的 `removeLocalTracksByKeys` 仍从 `Library` 取。

**验证**：

- 本地库导入/删除、歌单增删改、封面、导入导出全部回归。
- 下载完成后刷新列表，不触发 Search/Explore 重渲染。

### Phase 5：`NavigationContext`

**改动**：

- `nav`、`selectNav`、`focusSearch`、`setView`。
- 迁移 `DownloadsPage`、`HistoryPage`、`SourcePage`。
- `AppSidebar` 仍通过 props 接收导航，不强行改 Context。

**验证**：

- 侧栏切页、全局搜索聚焦、下载页“去搜索/去设置”跳转。
- `nav` 变化只影响导航消费者。

### Phase 6：`SettingsContext`

**改动**：

- 22 个键：音质、播放、下载、系统、音源、快捷键、歌词、媒体键偏好。
- 迁移 `PlaybackSettings`、`QualitySettings`、`DownloadSettings`、`SystemSettings`、`SourceSettings`、`LyricsSettings`。
- `SettingsContext` 的值只在这些设置变化时更新。

**验证**：

- 每个设置分区逐项切换，主进程持久化、重启恢复不变。
- 改播放设置不触发 Account/History/Source 重渲染。

### Phase 7：`AppearanceContext` + `AccountContext`

**改动**：

- `AppearanceContext`：17 个键（主题、字号、液态玻璃、关闭行为、减少动效、壁纸）。
- `AccountContext`：`statuses`、`startLogin`、`doLogout`；`AccountCard` 改为 AccountPage 直接 import。
- 迁移 `GeneralSettings`、`WallpaperSettings`、`AccountPage`、`SourcePage`。
- 此时 `UIContext` 应只剩空壳，删除它和 `useUiContextValue.js`。

**验证**：

- 主题/壁纸/字号/关闭行为/减少动效全部回归。
- 登录/登出/账号状态在 AccountPage 与 SourcePage 同步。
- 代码中不再有 `useUI()`。

### Phase 8（已完成）：`PlayerContext` 状态/动作分离

**状态**：已实施。`PlayerStateContext` 11 键、`PlayerActionsContext` 29 键；`DownloadsPage` 只订阅动作，其余页面按需拆成两个 hook 调用。

**前提**：前 7 步完成且质量门稳定。没有播放边缘 Bug 时，可以不做。

**改动**：

- `PlayerStateContext`：`current`、`isPlaying`、`playlist`、`detailList`、`queueSelected`、`queueSelectMode`、`lyrics`、`meta`、`lyricOffset`、`lyricOverride`、`lyricRef`、`audioRef` 等。
- `PlayerActionsContext`：`onTrackPlay`、`onTrackDouble`、`onTrackContext`、拖拽、`playAll`、`shuffleAll`、`playFromList`、`nextTrack`、`prevTrack`、`togglePlay`、队列编辑、`closeStage`、歌词动作等。
- `DownloadsPage` 改为只订阅 `PlayerActions`。
- 其余页面按需拆成两个 hook 调用。

**验证**：

- 播放/暂停/切歌/队列编辑/舞台关闭/歌词弹层。
- 播放态变化时，只读动作的 `DownloadsPage` 不重渲染。

## 5. 测试与验收

### 5.1 字段契约

扩展 `test/context-contract.test.mjs`：

- 每个 Context 对应一个 value 文件或 App 内联值。
- 继续校验页面解构键全部存在于对应 Provider value。
- 新增 `AppActions`、`Navigation`、`Settings`、`Appearance`、`Account`、`History`、`Download`、`Search`、`Explore` 的映射。
- `AccountCard` 不再作为 Context 字段校验。

### 5.2 渲染边界测试

新增 `test/ui/context-boundaries.test.jsx`，用最小 Provider + 计数器组件验证：

1. 更新 `SearchContext` 的 `searchRows`，`Download` 消费者渲染次数不变。
2. 更新 `DownloadContext` 的 `downloads`，`Search` 消费者渲染次数不变。
3. 更新 `SettingsContext` 的 `playbackPrefs`，`Navigation` 消费者渲染次数不变。
4. 更新 `PlayerStateContext` 的 `isPlaying`，只订阅 `PlayerActions` 的消费者渲染次数不变。
5. 更新 `AppActionsContext` 内部任意 setter 的“使用”不会发生，因为值对象引用稳定；断言 Provider value 在父组件重渲染后仍是同一引用。

这个测试是判断“架构收益是否真实存在”的依据；如果某项没有可测差异，就不拆。

### 5.3 质量门

每一步结束都跑：

```powershell
npm run check
npm run smoke
```

最终验收：

- Node 287 + UI 68（30 个文件）全过（当时口径；当前为 Node 358 + UI 68）；新增边界测试与 Player Context 键契约计入 UI。
- `git diff --check` 无空白错误。
- `src` 中不再出现 `useUI()`、`useLibrary()`（如果 Library 也拆完）。
- 构建体积不出现异常增长（Context 本身开销很小，主要看是否误引入依赖）。

## 6. 风险与停止条件

**主要风险**：

1. `useMemo` 依赖漏项：字段契约测试查不出，必须靠渲染边界测试和设置项回归。
2. Provider 值引用不稳定：`AppActionsContext` 必须用稳定 setter + memo；如果某个 setter 每次渲染都变，拆分收益会被抵消。
3. `SourcePage` 同时依赖 `Search`、`Explore`、`Library`，迁移时容易漏字段；先改 hook 调用，不改页面内部逻辑。
4. 18 个 UI 消费者的机械改动面大；按 Phase 1 一次性迁移 `setToast` 相关，其他 UI 字段留在旧 Context，避免大爆炸。

**停止条件**：

- 边界测试显示目标场景没有可测的重渲染差异，停止后续拆分。
- 任一阶段需要改播放/搜索/下载业务语义，停止并拆出单独任务。
- `npm run check` 或 smoke 连续两次无法恢复，回退该阶段，不继续叠加。

## 7. 非目标

- 不把 App 状态搬进 Redux/Zustand 等外部 store。
- 不为了减少行数拆 `App.jsx` 的普通状态。
- 不改 `play` 状态机、取流重试、音源协议。
- 不动 CSS、视觉层、液态玻璃。
- 不提交、不打包、不发布。

## 8. 建议的第一个改动批次

只做 Phase 1：

1. 新增 `AppActionsContext`。
2. 从 `useUiContextValue` 移除 4 个稳定 setter。
3. 迁移 18 个 UI 消费者中的 `setToast` / 弹层 setter。
4. 跑 `npm run check` + `npm run smoke`。
5. 加一条边界测试：父组件重渲染时 `AppActionsContext` 的 value 引用不变。

这一批不改任何业务逻辑，是本计划里风险最低、收益最直接的一刀。完成后再决定是否继续 Phase 2。
