import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import PlaybackArea from '../../src/ui/PlaybackArea.jsx'

vi.mock('../../src/components/StageLayer.jsx', () => ({
  default: ({ open, children }) => (
    <section data-testid="stage" data-open={String(open)}>
      {children}
    </section>
  ),
}))
vi.mock('../../src/components/PlayerBar.jsx', () => ({
  default: ({ track, transport, barRef }) => (
    <footer
      data-testid="player-bar"
      data-title={track?.current?.title || ''}
      data-view={transport?.view || ''}
      data-bar={barRef ? 'yes' : 'no'}
    />
  ),
}))
vi.mock('../../src/components/PlayerSettingsPopover.jsx', () => ({
  default: ({ open }) => <div data-testid="player-settings" data-open={String(open)} />,
}))

describe('PlaybackArea', () => {
  it('把舞台、播放条与播放设置按原顺序渲染，并透传分组 props', () => {
    const barRef = { current: null }
    render(
      <PlaybackArea
        stage={{ open: true, children: <span data-testid="stage-page" /> }}
        playerBar={{
          track: { current: { title: '测试曲目' } },
          transport: { view: 'main' },
          barRef,
        }}
        loginDialog={<div data-testid="login-dialog" />}
        settings={{ open: false }}
      />,
    )

    const stage = screen.getByTestId('stage')
    const playerBar = screen.getByTestId('player-bar')
    const login = screen.getByTestId('login-dialog')
    const settings = screen.getByTestId('player-settings')

    expect(stage).toHaveAttribute('data-open', 'true')
    expect(stage).toContainElement(screen.getByTestId('stage-page'))
    expect(playerBar).toHaveAttribute('data-title', '测试曲目')
    expect(playerBar).toHaveAttribute('data-view', 'main')
    expect(playerBar).toHaveAttribute('data-bar', 'yes')
    expect(settings).toHaveAttribute('data-open', 'false')
    expect(stage.nextElementSibling).toBe(playerBar)
    expect(playerBar.nextElementSibling).toBe(login)
    expect(login.nextElementSibling).toBe(settings)
  })
})
