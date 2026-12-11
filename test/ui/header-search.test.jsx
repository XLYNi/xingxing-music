import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import HeaderSearch from '../../src/components/HeaderSearch.jsx'

afterEach(() => {
  delete window.electronAPI
})

/* ElectronAPI() 会把 sources.* 展开成扁平方法；只装需要的通道，其余按"这个源没有联想"跳过。 */
function installSuggest({ qq, netease, qishui, lx } = {}) {
  window.electronAPI = {
    sources: {
      qq: qq ? { qqSuggest: qq } : {},
      netease: netease ? { neteaseSuggest: netease } : {},
      qishui: qishui ? { qishuiSuggest: qishui } : {},
      lx: lx ? { lxSuggest: lx } : {},
    },
  }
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
    const qq = vi.fn(async () => ({
      ok: true,
      list: [{ word: '牵丝戏', type: 'song', sub: '银临/Aki阿杰' }],
    }))
    installSuggest({ qq })
    const { props } = renderSearch()
    fireEvent.change(screen.getByLabelText('全局搜索'), { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy())
    expect(qq).toHaveBeenCalledWith('牵')
    fireEvent.click(screen.getByRole('option', { name: /牵丝戏/ }))
    expect(props.setKeyword).toHaveBeenCalledWith('牵丝戏')
    expect(props.onSearch).toHaveBeenCalledTimes(1)
    expect(props.onSearch.mock.calls[0][1]).toBe('牵丝戏')
    expect(screen.queryByRole('listbox')).toBeNull()
    // 写回同一个词不能再来一轮联想，否则搜索完下拉会自己弹第二遍
    await new Promise((r) => setTimeout(r, 320))
    expect(qq).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('多平台联想按下发顺序轮转合并，并标出各自平台', async () => {
    installSuggest({
      qq: vi.fn(async () => ({ ok: true, list: [{ word: '牵丝戏', type: 'song', sub: '银临' }] })),
      netease: vi.fn(async () => ({ ok: true, list: [{ word: '晴天', type: 'song', sub: '周杰伦' }] })),
    })
    renderSearch()
    fireEvent.change(screen.getByLabelText('全局搜索'), { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('option', { name: /晴天/ })).toBeTruthy())
    const listbox = screen.getByRole('listbox')
    const rows = [...listbox.querySelectorAll('[role="option"]')].map((el) => el.textContent)
    // QQ 的联想排第一，网易的紧随其后——而不是被 QQ 的满额结果挤没
    expect(rows[0]).toContain('牵丝戏')
    expect(rows[0]).toContain('QQ')
    expect(rows[1]).toContain('晴天')
    expect(rows[1]).toContain('网易')
  })

  it('搜索进行中点选建议也会发起搜索', async () => {
    installSuggest({
      qq: vi.fn(async () => ({ ok: true, list: [{ word: '牵丝戏', type: 'song', sub: '' }] })),
    })
    const { props } = renderSearch({ searching: true })
    fireEvent.change(screen.getByLabelText('全局搜索'), { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('option', { name: /牵丝戏/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('option', { name: /牵丝戏/ }))
    expect(props.onSearch).toHaveBeenCalledTimes(1)
    expect(props.onSearch.mock.calls[0][1]).toBe('牵丝戏')
  })

  it('选中之后迟到的联想不会把下拉重新弹出来', async () => {
    /** @type {(value: unknown) => void} */
    let release = () => {}
    const qq = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, list: [{ word: '牵丝戏', type: 'song', sub: '' }] })
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
    installSuggest({ qq })
    renderSearch()
    const input = screen.getByLabelText('全局搜索')
    fireEvent.change(input, { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('option', { name: /牵丝戏/ })).toBeTruthy())
    // 继续敲字：第二轮请求在途，列表还停在上一次的结果上
    fireEvent.change(input, { target: { value: '牵手' } })
    await new Promise((r) => setTimeout(r, 300))
    expect(qq).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('option', { name: /牵丝戏/ }))
    release({ ok: true, list: [{ word: '牵手', type: 'song', sub: '苏芮' }] })
    await new Promise((r) => setTimeout(r, 60))
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('回车搜索后在途联想不会把下拉重新弹出来', async () => {
    /** @type {(value: unknown) => void} */
    let release = () => {}
    const qq = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    installSuggest({ qq })
    const { props } = renderSearch()
    fireEvent.change(screen.getByLabelText('全局搜索'), { target: { value: '牵' } })
    await vi.waitFor(() => expect(qq).toHaveBeenCalled())
    fireEvent.submit(screen.getByRole('search'))
    expect(props.onSearch).toHaveBeenCalledTimes(1)
    release({ ok: true, list: [{ word: '牵丝戏', type: 'song', sub: '' }] })
    await new Promise((r) => setTimeout(r, 60))
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('末行「搜索当前词」直接把输入框里的词搜出去', async () => {
    installSuggest({ qq: vi.fn(async () => ({ ok: true, list: [] })) })
    const { props } = renderSearch()
    fireEvent.change(screen.getByLabelText('全局搜索'), { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('option', { name: /搜索“牵”/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('option', { name: /搜索“牵”/ }))
    expect(props.onSearch).toHaveBeenCalledTimes(1)
    expect(props.onSearch.mock.calls[0][1]).toBe('牵')
  })

  it('慢源不拖住下拉：先回来的源先出，后到的补上', async () => {
    /** @type {(value: unknown) => void} */
    let release = () => {}
    const slow = new Promise((resolve) => {
      release = resolve
    })
    installSuggest({
      qq: vi.fn(async () => ({ ok: true, list: [{ word: '牵丝戏', type: 'song', sub: '' }] })),
      netease: () => slow,
    })
    renderSearch()
    const input = screen.getByLabelText('全局搜索')
    fireEvent.change(input, { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('option', { name: /牵丝戏/ })).toBeTruthy())
    // 网易还在路上，下拉不能因此空着等它
    expect(screen.queryByRole('option', { name: /晴天/ })).toBeNull()
    release({ ok: true, list: [{ word: '晴天', type: 'song', sub: '周杰伦' }] })
    await vi.waitFor(() => expect(screen.getByRole('option', { name: /晴天/ })).toBeTruthy())
  })

  it('鼠标划过不抢键盘游标', async () => {
    installSuggest({
      qq: vi.fn(async () => ({
        ok: true,
        list: [
          { word: '牵丝戏', type: 'song', sub: '' },
          { word: '牵手', type: 'song', sub: '' },
        ],
      })),
    })
    renderSearch()
    const input = screen.getByLabelText('全局搜索')
    fireEvent.change(input, { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('option', { name: /牵手/ })).toBeTruthy())
    const second = screen.getByRole('option', { name: /牵手/ })
    fireEvent.mouseEnter(second)
    expect(second).toHaveAttribute('aria-selected', 'false')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /牵丝戏/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('Esc 收起联想下拉', async () => {
    installSuggest({
      qq: vi.fn(async () => ({ ok: true, list: [{ word: '牵手', type: 'song', sub: '苏芮' }] })),
    })
    renderSearch()
    const input = screen.getByLabelText('全局搜索')
    fireEvent.change(input, { target: { value: '牵' } })
    await vi.waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy())
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('全部音源都没有联想时，只剩「搜索当前词」这一条出口', async () => {
    const qq = vi.fn(async () => ({ ok: false, msg: 'HTTP 403', list: [] }))
    installSuggest({ qq })
    renderSearch()
    fireEvent.change(screen.getByLabelText('全局搜索'), { target: { value: '牵' } })
    await vi.waitFor(() => expect(qq).toHaveBeenCalled())
    await vi.waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy())
    const rows = screen.getAllByRole('option')
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('搜索“牵”')
  })
})
