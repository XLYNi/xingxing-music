import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import AppFrame from '../../src/ui/AppFrame.jsx'

vi.mock('../../src/components/WindowControls.jsx', () => ({
  default: () => <div data-testid="window-controls" />,
}))
vi.mock('../../src/ui/Wall.jsx', () => ({
  default: () => <div data-testid="wall" />,
}))

describe('AppFrame', () => {
  it('把侧栏、内容区与浮层放回固定骨架，内容区类名和 ref 原样透传', () => {
    const ref = { current: null }
    const { container } = render(
      <AppFrame
        isMaximized
        theme="dark"
        sidebar={<nav data-testid="sidebar" />}
        content={<section data-testid="page" />}
        contentClassName="content source-transition-host"
        contentRef={ref}
      >
        <div data-testid="overlay" />
      </AppFrame>,
    )

    expect(screen.getByTestId('window-controls')).toBeInTheDocument()
    expect(screen.getByTestId('wall')).toBeInTheDocument()
    expect(screen.getByTestId('sidebar')).toBeInTheDocument()
    expect(screen.getByTestId('page')).toBeInTheDocument()

    const app = container.querySelector('.app')
    const body = app.querySelector('.body')
    expect(body).toContainElement(screen.getByTestId('sidebar'))
    const main = body.querySelector('main')
    expect(main).toHaveClass('content', 'source-transition-host')
    expect(main).toContainElement(screen.getByTestId('page'))
    expect(app.lastElementChild).toBe(screen.getByTestId('overlay'))
  })
})
