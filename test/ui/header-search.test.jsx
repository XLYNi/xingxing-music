import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import HeaderSearch from '../../src/components/HeaderSearch.jsx'

afterEach(() => {
  delete window.electronAPI
})

/* 只装 sources.qq.qqSuggest：ElectronAPI() 会把命名空间展开成扁平方法。 */
function installSuggest(qqSuggest) {
  window.electronAPI = { sources: { qq: { qqSuggest } } }
}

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

  it('输入后出现联想，点选把词写回并直接搜索', async () => {
    const qqSuggest = vi.fn(async () => ({
      ok: true,
      list: [{ word: '牵丝戏', type: 'song', sub: '银临/Aki阿杰' }],
    }))
    installSuggest(qqSuggest)
    const { props } = renderSearch()
    fireEvent.change(screen.getByLabelText('全局搜索'), { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy())
    expect(qqSuggest).toHaveBeenCalledWith('牵')
    fireEvent.click(screen.getByRole('option', { name: /牵丝戏/ }))
    expect(props.setKeyword).toHaveBeenCalledWith('牵丝戏')
    expect(props.onSearch).toHaveBeenCalledTimes(1)
    expect(props.onSearch.mock.calls[0][1]).toBe('牵丝戏')
    expect(screen.queryByRole('listbox')).toBeNull()
    // 写回同一个词不能再来一轮联想，否则搜索完下拉会自己弹第二遍
    await new Promise((r) => setTimeout(r, 320))
    expect(qqSuggest).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('Esc 收起联想下拉', async () => {
    installSuggest(vi.fn(async () => ({ ok: true, list: [{ word: '牵手', type: 'song', sub: '苏芮' }] })))
    renderSearch()
    const input = screen.getByLabelText('全局搜索')
    fireEvent.change(input, { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy())
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('联想请求失败时保持静默，不出现空下拉', async () => {
    const qqSuggest = vi.fn(async () => ({ ok: false, msg: 'HTTP 403', list: [] }))
    installSuggest(qqSuggest)
    renderSearch()
    fireEvent.change(screen.getByLabelText('全局搜索'), { target: { value: '牵' } })
    await vi.waitFor(() => expect(qqSuggest).toHaveBeenCalled())
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})
