// 把 App.jsx 的 renderContent / renderStage 换成页面分发（页面文件由 extract-pages.cjs 生成）
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const appPath = path.join(root, 'src/App.jsx')
const raw = fs.readFileSync(appPath, 'utf8')
const nl = raw.includes('\r\n') ? '\r\n' : '\n'
const lines = raw.split(/\r?\n/)

// 边界自检
const assertLine = (n, needle) => {
  if (!lines[n - 1].includes(needle)) throw new Error(`第 ${n} 行不是预期的「${needle}」：${lines[n - 1]}`)
}
assertLine(884, 'const renderContent = () => {')
assertLine(1412, '}')
assertLine(1431, 'const renderStage = () => (')
assertLine(1494, ')')
assertLine(1408, 'AccountCard p="qq"')
assertLine(29, 'EntryCard')

// 103 个页面 props（来自 extract-pages.cjs 的并集）
const PROPS = ('AccountCard allFilter audioRef changeFontScale changeTheme changeWallInk changeWallVeil clearQueue ' +
  'clearSearchHistory closeStage confirmRemoveFromQueue contextListsRef current currentLyricIndex dedupeLibrary ' +
  'deletePlaylist detailList discover doSearch downloads dragIndexRef dragListIdRef fontScale history importTracks ' +
  'isPlaying keyword loadLxHot loadLxThemes localLibrary lxHot lxHotLoading lxPlatform lxThemes lxThemesLoading ' +
  'lxToplists lyricOffset lyricOverride lyricRef lyrics meta myPlaylists nav nextTrack onDragEndStable ' +
  'onDragStartStable onDropPlaylist onDropQueue onTrackContext onTrackDouble onTrackPlay pickWall playAll ' +
  'playFromList playlist prevTrack queueSelectMode queueSelected refreshDownloads removeFromLibrary ' +
  'removeSelectedFromQueue removeTrackFromPlaylist resetWall runSearchFromHistory searchErr searchHistory ' +
  'searchNotice searchResults searchRows searchSort searchSources searching selectNav setAddToPlaylistFor ' +
  'setAllFilter setCurrentTime setDetailList setHistory setLxPlatform setLyricCandidates setLyricMsg setLyricOffset ' +
  'setLyricSearchKw setPlaylistDialog setPlaylistName setQueueSelectMode setQueueSelected setSearchErr ' +
  'setSearchResults setSearchSort setSearching setShowLyricDialog setShowPlayerSettings setToast setView shuffleAll ' +
  'startLogin statuses theme togglePlay toggleQueueSelect wall wallInputRef').split(/\s+/).filter(Boolean)

const stageTail = lines.slice(1415, 1430) // closeStage / toggleStage / swipeY / wheel / touch 仍留在 App

const block = [
  '  // ---------- 内容区 ----------',
  '  // 页面 JSX 已搬到 src/pages/*.jsx（纯镜像搬运，逻辑零改动）；这里只按 nav 分发',
  '  // 用惰性 getter 构造 props：所有依赖都在渲染时才取值，不会踩到后续声明的 TDZ',
  '  const buildPageProps = () => ({',
  ...PROPS.map((n) => `    ${n},`),
  '  })',
  '',
  '  const renderContent = () => {',
  '    const p = buildPageProps()',
  "    if (nav === 'playlist') return PlaylistPage(p)",
  "    if (nav === 'downloads') return DownloadsPage(p)",
  "    if (nav === 'all') return SearchPage(p)",
  "    if (nav === 'settings') return SettingsPage(p)",
  "    if (nav === 'library') return LibraryPage(p)",
  "    if (nav === 'queue') return QueuePage(p)",
  "    if (nav === 'history') return HistoryPage(p)",
  "    if (nav === 'qq' || nav === 'lx' || nav === 'netease' || nav === 'qishui') return SourcePage(p)",
  '    return AccountPage(p)',
  '  }',
  '',
  '  // ---------- 正在播放：全屏浮层 ----------',
  '  const renderStage = () => StagePage(buildPageProps())',
]

const newLines = [
  ...lines.slice(0, 883), // 到 883（1..883）
  ...block,
  ...stageTail,             // 1415..1430 收起手势
  ...lines.slice(1494),     // 1494 之后（1494 是 renderStage 的收尾 ')'，已由上面替代）
]

// 页面 import
newLines.splice(29, 0,
  "import PlaylistPage from './pages/PlaylistPage.jsx'",
  "import DownloadsPage from './pages/DownloadsPage.jsx'",
  "import SearchPage from './pages/SearchPage.jsx'",
  "import SettingsPage from './pages/SettingsPage.jsx'",
  "import LibraryPage from './pages/LibraryPage.jsx'",
  "import QueuePage from './pages/QueuePage.jsx'",
  "import HistoryPage from './pages/HistoryPage.jsx'",
  "import SourcePage from './pages/SourcePage.jsx'",
  "import StagePage from './pages/StagePage.jsx'",
  "import AccountPage from './pages/AccountPage.jsx'",
)

// 备份
const bak = path.join(root, '.css-backup', 'App.before-pages.jsx')
fs.mkdirSync(path.dirname(bak), { recursive: true })
if (!fs.existsSync(bak)) fs.writeFileSync(bak, raw, 'utf8')

fs.writeFileSync(appPath, newLines.join(nl), 'utf8')
console.log('spliced. lines: ' + lines.length + ' -> ' + newLines.length)
