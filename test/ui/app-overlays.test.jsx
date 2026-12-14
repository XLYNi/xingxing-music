import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import AppOverlays from '../../src/ui/AppOverlays.jsx'

vi.mock('../../src/ui/lazyLayers.js', () => ({
  LiveWallDialog: ({ liveDialog, currentLive }) => (
    <div data-testid="live" data-id={liveDialog?.id || ''} data-current={currentLive || ''} />
  ),
  ShortcutsDialog: ({ shortcuts }) => <div data-testid="shortcuts" data-keys={shortcuts?.playPause || ''} />,
  LyricDialog: ({ lyricCandidates }) => <div data-testid="lyric" data-count={lyricCandidates?.length ?? 0} />,
  PlaylistDialog: ({ playlistDialog, playlistName }) => (
    <div data-testid="playlist" data-mode={playlistDialog?.mode || ''} data-name={playlistName} />
  ),
  AddPlaylistDialog: ({ addToPlaylistFor }) => (
    <div data-testid="add-playlist" data-count={addToPlaylistFor?.length ?? 0} />
  ),
  TrackContextMenu: ({ downloading }) => (
    <div data-testid="ctx" data-downloading={String(Boolean(downloading))} />
  ),
}))

const audioRef = { current: null }

function makeProps(overrides = {}) {
  return {
    liveWall: {
      dialog: null,
      dialogRef: { current: null },
      busy: false,
      onClose: vi.fn(),
      onPickLocal: vi.fn(),
      onScanWe: vi.fn(),
      onPickFolder: vi.fn(),
      onApply: vi.fn(),
      current: '',
    },
    shortcuts: {
      open: false,
      dialogRef: { current: null },
      prefs: { playPause: 'Space' },
      onClose: vi.fn(),
    },
    lyricDialog: {
      open: false,
      dialogRef: { current: null },
      onClose: vi.fn(),
      keyword: '',
      setKeyword: vi.fn(),
      onSearch: vi.fn(),
      searching: false,
      onLoadLocal: vi.fn(),
      message: '',
      candidates: [],
      onApply: vi.fn(),
      sourceName: 'QQ',
      override: null,
      onResetOverride: vi.fn(),
    },
    playlistDialogs: {
      dialog: null,
      dialogRef: { current: null },
      onCloseDialog: vi.fn(),
      name: '',
      setName: vi.fn(),
      onSubmit: vi.fn(),
      addTarget: null,
      addRef: { current: null },
      onCloseAdd: vi.fn(),
      myPlaylists: [],
      onAddTracks: vi.fn(),
      onCreate: vi.fn(),
    },
    contextMenu: {
      menu: null,
      menuRef: { current: null },
      onClose: vi.fn(),
      onPlayNow: vi.fn(),
      onPlayNext: vi.fn(),
      onEnqueue: vi.fn(),
      onAddToPlaylist: vi.fn(),
      onShowDetails: vi.fn(),
      onDownload: vi.fn(),
      onRemoveFromQueue: vi.fn(),
      downloading: false,
      downloadProgress: {},
    },
    audio: { epoch: 0, audioRef },
    ...overrides,
  }
}

describe('AppOverlays', () => {
  it('按固定顺序挂载浮层与音频，并透传分组 props', async () => {
    const props = makeProps()
    props.liveWall = { ...props.liveWall, dialog: { id: 'w1' }, current: 'live-1' }
    props.shortcuts.open = true
    props.lyricDialog.open = true
    props.lyricDialog.candidates = [{ text: 'a' }, { text: 'b' }]
    props.playlistDialogs.dialog = { mode: 'create' }
    props.playlistDialogs.name = '新歌单'
    props.contextMenu.downloading = true

    const { container } = render(<AppOverlays {...props} />)

    const live = await screen.findByTestId('live')
    expect(live).toHaveAttribute('data-id', 'w1')
    expect(live).toHaveAttribute('data-current', 'live-1')
    expect(await screen.findByTestId('shortcuts')).toHaveAttribute('data-keys', 'Space')
    expect(await screen.findByTestId('lyric')).toHaveAttribute('data-count', '2')
    expect(await screen.findByTestId('playlist')).toHaveAttribute('data-name', '新歌单')
    expect(screen.getByTestId('ctx')).toHaveAttribute('data-downloading', 'true')

    const order = Array.from(container.querySelectorAll('[data-testid]')).map((node) => node.dataset.testid)
    expect(order).toEqual(['live', 'shortcuts', 'lyric', 'playlist', 'ctx'])
    expect(container.querySelector('audio')).toBe(container.lastElementChild)
  })

  it('EQ 拆线时整根音频元素重建，ref 指向新元素', () => {
    const ref = { current: null }
    const props = makeProps({ audio: { epoch: 0, audioRef: ref } })
    const { container, rerender } = render(<AppOverlays {...props} />)
    const first = container.querySelector('audio')
    expect(first).not.toBeNull()
    expect(ref.current).toBe(first)

    props.audio = { epoch: 1, audioRef: ref }
    rerender(<AppOverlays {...props} />)
    const second = container.querySelector('audio')
    expect(second).not.toBe(first)
    expect(ref.current).toBe(second)
  })

  it('加入歌单弹层在歌单命名弹层打开时让位，关闭后恢复', async () => {
    const props = makeProps()
    props.playlistDialogs.addTarget = [{ key: 'a' }, { key: 'b' }]

    const { rerender } = render(<AppOverlays {...props} />)
    expect(await screen.findByTestId('add-playlist')).toHaveAttribute('data-count', '2')
    expect(screen.queryByTestId('playlist')).toBeNull()

    props.playlistDialogs = { ...props.playlistDialogs, dialog: { mode: 'create' } }
    rerender(<AppOverlays {...props} />)
    expect(screen.queryByTestId('add-playlist')).toBeNull()
    expect(await screen.findByTestId('playlist')).toBeInTheDocument()
  })
})
