import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { api } = vi.hoisted(() => ({
  api: {
    checkUpdateManifest: vi.fn(),
    getAppUpdateStatus: vi.fn(),
    onAppUpdateStatus: vi.fn(),
    checkAppUpdate: vi.fn(),
    downloadAppUpdate: vi.fn(),
    installAppUpdate: vi.fn(),
    openManualUpdate: vi.fn(),
    openLanzouUpdate: vi.fn(),
  },
}))

vi.mock('../../src/lib/trackUtils.js', () => ({ ElectronAPI: () => api }))

import UpdatePrompt from '../../src/components/UpdatePrompt.jsx'

describe('UpdatePrompt 启动更新提醒', () => {
  beforeEach(() => {
    localStorage.clear()
    api.checkUpdateManifest.mockReset().mockResolvedValue({
      ok: true,
      hasUpdate: true,
      version: '1.0.5',
      notes: '修复桌面歌词闪烁',
    })
    api.getAppUpdateStatus.mockReset().mockResolvedValue({ ok: true, state: 'idle' })
    api.onAppUpdateStatus.mockReset().mockReturnValue(() => {})
    api.checkAppUpdate.mockReset().mockResolvedValue({ ok: true, state: 'available', version: '1.0.5' })
    api.downloadAppUpdate.mockReset().mockResolvedValue({ ok: true })
    api.installAppUpdate.mockReset().mockResolvedValue({ ok: true })
    api.openManualUpdate.mockReset().mockResolvedValue({ ok: true })
    api.openLanzouUpdate.mockReset().mockResolvedValue({ ok: true })
  })

  it('清单报新版本时弹出提醒与更新说明', async () => {
    render(<UpdatePrompt />)
    expect(await screen.findByText('发现新版本 v1.0.5')).toBeTruthy()
    expect(screen.getByText('修复桌面歌词闪烁')).toBeTruthy()
    expect(screen.getByText('GitHub')).toBeTruthy()
    expect(screen.getByText('夸克网盘')).toBeTruthy()
    expect(screen.getByText('蓝奏云')).toBeTruthy()
    expect(screen.getByText(/自动复制提取密码 1234/)).toBeTruthy()
  })

  it('点夸克后打开网盘并把版本记为已提醒', async () => {
    render(<UpdatePrompt />)
    const btn = await screen.findByText('夸克网盘')
    btn.click()
    await waitFor(() => expect(api.openManualUpdate).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText('发现新版本 v1.0.5')).toBeNull())
    expect(localStorage.getItem('xx-update-dismissed-version')).toBe('1.0.5')
  })

  it('点蓝奏云后打开分享页并把版本记为已提醒', async () => {
    render(<UpdatePrompt />)
    const btn = await screen.findByText('蓝奏云')
    btn.click()
    await waitFor(() => expect(api.openLanzouUpdate).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText('发现新版本 v1.0.5')).toBeNull())
    expect(localStorage.getItem('xx-update-dismissed-version')).toBe('1.0.5')
  })

  it('同版本已提醒过就不再弹', async () => {
    localStorage.setItem('xx-update-dismissed-version', '1.0.5')
    render(<UpdatePrompt />)
    await waitFor(() => expect(api.checkUpdateManifest).toHaveBeenCalled())
    expect(screen.queryByText('发现新版本 v1.0.5')).toBeNull()
  })

  it('GitHub 路径先检查再下载', async () => {
    render(<UpdatePrompt />)
    ;(await screen.findByText('GitHub')).click()
    await waitFor(() => expect(api.checkAppUpdate).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(api.downloadAppUpdate).toHaveBeenCalledTimes(1))
  })
})
