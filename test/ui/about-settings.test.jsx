import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const { updateState } = vi.hoisted(() => ({
  updateState: { state: 'idle', feedHost: 'updates.example.com' },
}))

vi.mock('../../src/pages/settings/useAppUpdate.js', () => ({
  default: () => ({
    appUpdateMsg: '',
    checkAppUpdate: vi.fn(),
    checkingAppUpdate: false,
    downloadUpdate: vi.fn(),
    installUpdate: vi.fn(),
    updateState,
  }),
}))

vi.mock('../../src/ui/AppContexts.jsx', () => ({
  useSearch: () => ({ clearSearchHistory: vi.fn() }),
  useHistory: () => ({ clearPlaybackHistory: vi.fn() }),
  useAppActions: () => ({ setToast: vi.fn() }),
}))

import AboutSettings from '../../src/pages/settings/AboutSettings.jsx'

describe('AboutSettings 更新来源', () => {
  it('显示更新源主机与未签名提示', () => {
    render(
      <AboutSettings appInfo={{ version: '1.0.0', electron: '33', packaged: true, dataDir: 'C:\\data' }} />,
    )

    expect(screen.getByText('updates.example.com')).toBeTruthy()
    expect(screen.getByText(/当前更新包未做代码签名校验/)).toBeTruthy()
    expect(screen.getByText('打开夸克网盘')).toBeTruthy()
    expect(screen.getByText('打开蓝奏云')).toBeTruthy()
    expect(screen.getByText(/蓝奏云取最新安装包/)).toBeTruthy()
    expect(screen.getByText(/自动复制提取密码 1234/)).toBeTruthy()
  })
})
