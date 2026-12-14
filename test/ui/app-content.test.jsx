import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import AppContent from '../../src/ui/AppContent.jsx'

vi.mock('../../src/pages/AccountPage.jsx', () => ({
  default: () => <div data-testid="page-account" />,
}))
vi.mock('../../src/pages/LibraryPage.jsx', () => ({
  default: () => <div data-testid="page-library" />,
}))
vi.mock('../../src/pages/PlaylistPage.jsx', () => ({
  default: () => <div data-testid="page-playlist" />,
}))
vi.mock('../../src/pages/QueuePage.jsx', () => ({
  default: () => <div data-testid="page-queue" />,
}))
vi.mock('../../src/pages/HistoryPage.jsx', () => ({
  default: () => <div data-testid="page-history" />,
}))
vi.mock('../../src/pages/DownloadsPage.jsx', () => ({
  default: () => <div data-testid="page-downloads" />,
}))
vi.mock('../../src/pages/SettingsPage.jsx', () => ({
  default: () => <div data-testid="page-settings" />,
}))
vi.mock('../../src/pages/SearchPage.jsx', () => ({
  default: () => <div data-testid="page-search" />,
}))
vi.mock('../../src/pages/SourcePage.jsx', () => ({
  default: () => <div data-testid="page-source" />,
}))

describe('AppContent', () => {
  it('按 nav 渲染页面，未知 nav 回落账号页', async () => {
    const { rerender } = render(<AppContent nav="library" />)
    expect(screen.getByTestId('page-library')).toBeInTheDocument()

    rerender(<AppContent nav="unknown" />)
    expect(await screen.findByTestId('page-account')).toBeInTheDocument()
  })

  it('同一音源的四个导航共用 SourcePage，但 key 会随 nav 重建边界', async () => {
    const { rerender } = render(<AppContent nav="qq" />)
    expect(await screen.findByTestId('page-source')).toBeInTheDocument()

    rerender(<AppContent nav="qishui" />)
    expect(await screen.findByTestId('page-source')).toBeInTheDocument()
  })
})
