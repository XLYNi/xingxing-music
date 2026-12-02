import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SettingsContext } from '../../src/ui/AppContexts.jsx'
import QualitySettings from '../../src/pages/settings/QualitySettings.jsx'

describe('QualitySettings', () => {
  it('音质档位从 SettingsContext 读取并按来源回写', () => {
    const changeAudioQuality = vi.fn()
    const audioQuality = { qq: 'standard', netease: 'exhigh', lx: 'standard', qishui: 'standard' }

    render(
      <SettingsContext.Provider value={{ audioQuality, changeAudioQuality }}>
        <QualitySettings />
      </SettingsContext.Provider>,
    )

    fireEvent.click(screen.getAllByRole('button', { name: '无损' })[0])
    expect(changeAudioQuality).toHaveBeenCalledWith('qq', 'lossless')
  })
})
