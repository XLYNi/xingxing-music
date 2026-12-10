import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AppearanceContext } from '../../src/ui/AppContexts.jsx'
import GeneralSettings from '../../src/pages/settings/GeneralSettings.jsx'

// 通用设置只依赖 AppearanceContext；这里不挂 UIContext，防止外观字段再被塞回旧大对象。
describe('通用设置的外观接线', () => {
  it('通过 AppearanceContext 读取主题并切到深色', () => {
    const changeTheme = vi.fn()
    render(
      <AppearanceContext.Provider
        value={{
          theme: 'light',
          themeMode: 'light',
          fontScale: 1,
          liquidGlass: 0.5,
          reduceMotion: false,
          closeAction: 'quit',
          changeTheme,
          changeFontScale: vi.fn(),
          changeLiquidGlass: vi.fn(),
          changeReduceMotion: vi.fn(),
          changeCloseAction: vi.fn(),
        }}
      >
        <GeneralSettings />
      </AppearanceContext.Provider>,
    )

    fireEvent.click(screen.getByText('深色'))
    expect(changeTheme).toHaveBeenCalledWith('dark')
  })

  it('主题提供「跟随系统」档，选中时回传 system', () => {
    const changeTheme = vi.fn()
    render(
      <AppearanceContext.Provider
        value={{
          theme: 'light',
          themeMode: 'system',
          fontScale: 1,
          liquidGlass: 0.5,
          reduceMotion: false,
          closeAction: 'quit',
          changeTheme,
          changeFontScale: vi.fn(),
          changeLiquidGlass: vi.fn(),
          changeReduceMotion: vi.fn(),
          changeCloseAction: vi.fn(),
        }}
      >
        <GeneralSettings />
      </AppearanceContext.Provider>,
    )

    fireEvent.click(screen.getByText('跟随系统'))
    expect(changeTheme).toHaveBeenCalledWith('system')
  })
})
