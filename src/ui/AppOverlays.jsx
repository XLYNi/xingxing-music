/**
 * 应用级浮层与音频出口。
 *
 * 只负责按 App 给出的分组状态渲染，不产生额外 DOM 包裹；挂载顺序必须保持
 * 壁纸 → 快捷键 → 歌词 → 歌单 → 加入歌单 → 右键菜单 → audio。
 */
import { Suspense } from 'react'
import UpdatePrompt from '../components/UpdatePrompt.jsx'
import AudioOutlet from './AudioOutlet.jsx'
import {
  AddPlaylistDialog,
  LiveWallDialog,
  LyricDialog,
  PlaylistDialog,
  ShortcutsDialog,
  TrackContextMenu,
} from './lazyLayers.js'

/**
 * @typedef {import('react').ComponentProps<typeof LiveWallDialog>} LiveWallDialogProps
 * @typedef {import('react').ComponentProps<typeof ShortcutsDialog>} ShortcutsDialogProps
 * @typedef {import('react').ComponentProps<typeof LyricDialog>} LyricDialogProps
 * @typedef {import('react').ComponentProps<typeof PlaylistDialog>} PlaylistDialogProps
 * @typedef {import('react').ComponentProps<typeof AddPlaylistDialog>} AddPlaylistDialogProps
 * @typedef {import('react').ComponentProps<typeof TrackContextMenu>} TrackContextMenuProps
 */

/**
 * @typedef {Object} AppOverlaysProps
 * @property {{
 *   dialog: LiveWallDialogProps['liveDialog'] | null,
 *   dialogRef: LiveWallDialogProps['liveDialogRef'],
 *   busy: boolean,
 *   onClose: LiveWallDialogProps['onClose'],
 *   onPickLocal: LiveWallDialogProps['onPickLocal'],
 *   onScanWe: LiveWallDialogProps['onScanWe'],
 *   onPickFolder: LiveWallDialogProps['onPickFolder'],
 *   onApply: LiveWallDialogProps['onApply'],
 *   current: LiveWallDialogProps['currentLive'],
 * }} liveWall
 * @property {{
 *   open: boolean,
 *   dialogRef: ShortcutsDialogProps['shortcutsRef'],
 *   prefs: ShortcutsDialogProps['shortcuts'],
 *   onClose: ShortcutsDialogProps['onClose'],
 * }} shortcuts
 * @property {{
 *   open: boolean,
 *   dialogRef: LyricDialogProps['lyricDialogRef'],
 *   onClose: LyricDialogProps['onClose'],
 *   keyword: LyricDialogProps['lyricSearchKw'],
 *   setKeyword: LyricDialogProps['setLyricSearchKw'],
 *   onSearch: LyricDialogProps['searchLyricCandidates'],
 *   searching: LyricDialogProps['lyricSearching'],
 *   onLoadLocal: LyricDialogProps['loadLocalLyric'],
 *   message: LyricDialogProps['lyricMsg'],
 *   candidates: LyricDialogProps['lyricCandidates'],
 *   onApply: LyricDialogProps['applyLyricCandidate'],
 *   sourceName?: LyricDialogProps['sourceName'],
 *   override: LyricDialogProps['lyricOverride'],
 *   onResetOverride: LyricDialogProps['resetLyricOverride'],
 * }} lyricDialog
 * @property {{
 *   dialog: PlaylistDialogProps['playlistDialog'] | null,
 *   dialogRef: PlaylistDialogProps['playlistDialogRef'],
 *   onCloseDialog: PlaylistDialogProps['onClose'],
 *   name: PlaylistDialogProps['playlistName'],
 *   setName: PlaylistDialogProps['setPlaylistName'],
 *   onSubmit: PlaylistDialogProps['onSubmit'],
 *   addTarget: AddPlaylistDialogProps['addToPlaylistFor'] | null,
 *   addRef: AddPlaylistDialogProps['addPlaylistRef'],
 *   onCloseAdd: AddPlaylistDialogProps['onClose'],
 *   myPlaylists: AddPlaylistDialogProps['myPlaylists'],
 *   onAddTracks: AddPlaylistDialogProps['addTracksToPlaylist'],
 *   onCreate: AddPlaylistDialogProps['onCreatePlaylist'],
 * }} playlistDialogs
 * @property {TrackContextMenuProps} contextMenu
 * @property {{ epoch: number, audioRef: import('react').RefObject<HTMLAudioElement | null> }} audio
 */

/** @param {AppOverlaysProps} props */
export default function AppOverlays({
  liveWall,
  shortcuts,
  lyricDialog,
  playlistDialogs,
  contextMenu,
  audio,
}) {
  return (
    <>
      {/* 动态壁纸弹层：本地视频/实况图与 Wallpaper Engine 工程共用 */}
      {liveWall.dialog && (
        <Suspense fallback={null}>
          <LiveWallDialog
            liveDialogRef={liveWall.dialogRef}
            liveDialog={liveWall.dialog}
            liveBusy={liveWall.busy}
            onClose={liveWall.onClose}
            onPickLocal={liveWall.onPickLocal}
            onScanWe={liveWall.onScanWe}
            onPickFolder={liveWall.onPickFolder}
            onApply={liveWall.onApply}
            currentLive={liveWall.current}
          />
        </Suspense>
      )}

      {/* 快捷键说明弹层 */}
      {shortcuts.open && (
        <Suspense fallback={null}>
          <ShortcutsDialog
            shortcutsRef={shortcuts.dialogRef}
            shortcuts={shortcuts.prefs}
            onClose={shortcuts.onClose}
          />
        </Suspense>
      )}

      {/* 换歌词弹层——手动搜索歌词 / 加载本地 .lrc */}
      {lyricDialog.open && (
        <Suspense fallback={null}>
          <LyricDialog
            lyricDialogRef={lyricDialog.dialogRef}
            onClose={lyricDialog.onClose}
            lyricSearchKw={lyricDialog.keyword}
            setLyricSearchKw={lyricDialog.setKeyword}
            searchLyricCandidates={lyricDialog.onSearch}
            lyricSearching={lyricDialog.searching}
            loadLocalLyric={lyricDialog.onLoadLocal}
            lyricMsg={lyricDialog.message}
            lyricCandidates={lyricDialog.candidates}
            applyLyricCandidate={lyricDialog.onApply}
            sourceName={lyricDialog.sourceName}
            lyricOverride={lyricDialog.override}
            resetLyricOverride={lyricDialog.onResetOverride}
          />
        </Suspense>
      )}

      {/* 歌单命名弹层：新建 / 改名 */}
      {playlistDialogs.dialog && (
        <Suspense fallback={null}>
          <PlaylistDialog
            playlistDialog={playlistDialogs.dialog}
            playlistDialogRef={playlistDialogs.dialogRef}
            onClose={playlistDialogs.onCloseDialog}
            playlistName={playlistDialogs.name}
            setPlaylistName={playlistDialogs.setName}
            onSubmit={playlistDialogs.onSubmit}
          />
        </Suspense>
      )}

      {/* 加入歌单弹层：新建歌单打开时先隐藏本层但保留载荷，避免两个焦点陷阱同时存在 */}
      {playlistDialogs.addTarget && !playlistDialogs.dialog && (
        <Suspense fallback={null}>
          <AddPlaylistDialog
            addToPlaylistFor={playlistDialogs.addTarget}
            addPlaylistRef={playlistDialogs.addRef}
            onClose={playlistDialogs.onCloseAdd}
            myPlaylists={playlistDialogs.myPlaylists}
            addTracksToPlaylist={playlistDialogs.onAddTracks}
            onCreatePlaylist={playlistDialogs.onCreate}
          />
        </Suspense>
      )}

      {/* 歌曲右键菜单——下一首播放 / 加入队尾 / 查看详情 / 移出队列 */}
      <Suspense fallback={null}>
        <TrackContextMenu
          menu={contextMenu.menu}
          menuRef={contextMenu.menuRef}
          onClose={contextMenu.onClose}
          onPlayNow={contextMenu.onPlayNow}
          onPlayNext={contextMenu.onPlayNext}
          onEnqueue={contextMenu.onEnqueue}
          onAddToPlaylist={contextMenu.onAddToPlaylist}
          onShowDetails={contextMenu.onShowDetails}
          onDownload={contextMenu.onDownload}
          onRemoveFromQueue={contextMenu.onRemoveFromQueue}
          onMoveInQueue={contextMenu.onMoveInQueue}
          downloading={contextMenu.downloading}
          downloadProgress={contextMenu.downloadProgress}
        />
      </Suspense>

      {/* 启动更新提醒：国内版本清单或 GitHub 检查任一发现新版时弹一次 */}
      <UpdatePrompt />

      {/* key 随 EQ 拆线递增：换 key 让 React 卸载旧元素、挂载全新元素，彻底解除 Web Audio 接管 */}
      <AudioOutlet key={audio.epoch} audioRef={audio.audioRef} />
    </>
  )
}
