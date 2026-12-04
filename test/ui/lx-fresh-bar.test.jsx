import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import LxFreshBar from '../../src/components/LxFreshBar.jsx'

describe('LxFreshBar', () => {
  it('显示相对更新时间，点击刷新只回调一次', () => {
    const onRefresh = vi.fn()
    render(<LxFreshBar at={Date.now() - 3 * 60_000} loading={false} onRefresh={onRefresh} />)

    expect(screen.getByText('更新于 3 分钟前')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /刷新/ }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('更新时间文案用「刚刚」而不是分钟数', () => {
    render(<LxFreshBar at={Date.now() - 5_000} loading={false} onRefresh={vi.fn()} />)
    expect(screen.getByText('更新于 刚刚')).toBeTruthy()
  })

  it('没有时间戳时给加载文案，更新中按钮禁用', () => {
    render(<LxFreshBar at={0} loading onRefresh={vi.fn()} />)

    expect(screen.getByText('正在获取最新榜单')).toBeTruthy()
    const btn = screen.getByRole('button', { name: /更新中…/ })
    expect(btn.disabled).toBe(true)
  })
})
