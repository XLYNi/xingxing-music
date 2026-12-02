import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import HeaderSearch from '../../src/components/HeaderSearch.jsx'

function renderSearch(overrides = {}) {
  const props = {
    value: '',
    setKeyword: vi.fn(),
    onSearch: vi.fn(),
    onClear: vi.fn(),
    searching: false,
    inputRef: { current: null },
    active: false,
    ...overrides,
  }
  const view = render(<HeaderSearch {...props} />)
  return { ...view, props }
}

describe('HeaderSearch', () => {
  it('输入后提交会写回关键词并触发搜索', () => {
    const { props } = renderSearch()
    fireEvent.change(screen.getByLabelText('全局搜索'), { target: { value: '晴天' } })
    fireEvent.click(screen.getByRole('button', { name: '搜索' }))
    expect(props.setKeyword).toHaveBeenCalledWith('晴天')
    expect(props.onSearch).toHaveBeenCalledTimes(1)
    expect(props.onSearch.mock.calls[0][1]).toBe('晴天')
  })

  it('输入法选词中的 Enter 不会误发起搜索', () => {
    const { props } = renderSearch({ value: '晴天' })
    const form = screen.getByRole('search')
    const composing = new Event('submit', { bubbles: true, cancelable: true })
    Object.defineProperty(composing, 'isComposing', { value: true })
    fireEvent(form, composing)
    const legacy = new Event('submit', { bubbles: true, cancelable: true })
    Object.defineProperty(legacy, 'keyCode', { value: 229 })
    fireEvent(form, legacy)
    expect(props.onSearch).not.toHaveBeenCalled()
  })

  it('搜索中再次提交被忽略', () => {
    const { props } = renderSearch({ value: '晴天', searching: true })
    fireEvent.submit(screen.getByRole('search'))
    expect(props.onSearch).not.toHaveBeenCalled()
  })

  it('清空按钮同时清输入、关键词与结果', () => {
    const { props } = renderSearch({ value: '晴天' })
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    expect(props.setKeyword).toHaveBeenCalledWith('')
    expect(props.onClear).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('全局搜索')).toHaveValue('')
  })
})
