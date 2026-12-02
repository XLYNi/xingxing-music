import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import PlayerBar from '../../src/components/PlayerBar.jsx'

const baseProps = {
  track: {
    current: null,
    nextUp: null,
    meta: { title: '测试曲目', artist: '测试歌手', image: '' },
    onImgError: vi.fn(),
    isBuffering: false,
    liked: false,
    onToggleLike: vi.fn(),
  },
  transport: {
    toggleStage: vi.fn(),
    view: 'main',
    prevTrack: vi.fn(),
    togglePlay: vi.fn(),
    isPlaying: false,
    nextTrack: vi.fn(),
    duration: 0,
    seekingRef: { current: null },
    seek: vi.fn(),
  },
  playbackMode: {
    playMode: 'order',
    setPlayMode: vi.fn(),
    audioQuality: {},
    onChangeQuality: vi.fn(),
  },
  volumeControl: {
    muted: false,
    setMuted: vi.fn(),
    volume: 0.8,
    setVolume: vi.fn(),
    onVolumePreview: vi.fn(),
    volHint: false,
  },
  lyrics: {
    lyricOffset: 0,
    setLyricOffset: vi.fn(),
    desktopLyrics: false,
    setDesktopLyrics: vi.fn(),
  },
  settings: {
    showPlayerSettings: false,
    openPlayerSettings: vi.fn(),
    closePlayerSettings: vi.fn(),
    psBtnRef: { current: null },
  },
  barRef: { current: null },
}

function OffsetHarness() {
  const [offset, setOffset] = useState(1.5)
  return (
    <PlayerBar
      {...baseProps}
      lyrics={{ ...baseProps.lyrics, lyricOffset: offset, setLyricOffset: setOffset }}
    />
  )
}

describe('PlayerBar 歌词时间校准', () => {
  it('± 按钮按 0.5s 步进，非零时显示脏标记，重置回到 0', () => {
    const { container } = render(<OffsetHarness />)
    expect(screen.getByText('+1.5s')).toBeInTheDocument()
    expect(container.querySelector('.bar-calib')).toHaveClass('dirty')

    fireEvent.click(screen.getByLabelText('歌词提前'))
    expect(screen.getByText('+2.0s')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('歌词延后'))
    fireEvent.click(screen.getByLabelText('歌词延后'))
    expect(screen.getByText('+1.0s')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('重置偏移'))
    expect(screen.getByText('0.0s')).toBeInTheDocument()
    expect(container.querySelector('.bar-calib')).not.toHaveClass('dirty')
  })
})
