import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import useSearch from '../../src/hooks/useSearch.js'

/** 最小可用的 Electron 搜索 API；每个方法都可被单测替换。 */
function makeApi(overrides = {}) {
  return {
    openAudioFiles: vi.fn(),
    searchCancel: vi.fn(),
    qqSearch: vi.fn(async () => ({ ok: true, list: [{ key: 'qq:1', title: 'QQ 结果' }], hasMore: false })),
    neteaseSearch: vi.fn(async () => ({
      ok: true,
      list: [{ key: 'ne:1', title: '网易结果' }],
      hasMore: false,
    })),
    qishuiSearch: vi.fn(async () => ({
      ok: true,
      list: [{ key: 'qs:1', title: '汽水结果' }],
      hasMore: false,
    })),
    lxSearch: vi.fn(async (_kw, platform) => ({
      ok: true,
      list: [{ key: `lx:${platform}:1`, title: `落雪 ${platform}`, platform }],
      hasMore: false,
    })),
    ...overrides,
  }
}

function setup({ statuses = {}, keyword = '晴天', source = 'qq', lxPlatform = 'wy' } = {}) {
  const setKeyword = vi.fn()
  const setSearching = vi.fn()
  const setSearchErr = vi.fn()
  const setSearchResults = vi.fn()
  const setSearchNotice = vi.fn()
  const setNav = vi.fn()
  const setView = vi.fn()
  const setAllFilter = vi.fn()
  const setSearchHistory = vi.fn()
  const searchTokenRef = { current: 0 }
  const hook = renderHook(() =>
    useSearch({
      source,
      lxPlatform,
      keyword,
      statuses,
      searchTokenRef,
      setSearching,
      setSearchErr,
      setSearchResults,
      setSearchNotice,
      setNav,
      setView,
      setAllFilter,
      setKeyword,
      setSearchHistory,
    }),
  )
  return {
    ...hook,
    setters: {
      setKeyword,
      setSearching,
      setSearchErr,
      setSearchResults,
      setSearchNotice,
      setNav,
      setView,
      setAllFilter,
    },
    searchTokenRef,
  }
}

afterEach(() => {
  delete window.electronAPI
})

describe('useSearch', () => {
  it('浏览器预览没有 Electron API 时给出可读提示', async () => {
    const { result, setters } = setup()
    await act(async () => {
      await result.current.handleGlobalSearch(null, '晴天')
    })
    expect(setters.setNav).toHaveBeenCalledWith('all')
    expect(setters.setSearchErr).toHaveBeenCalledWith('请在桌面应用中搜索在线音乐')
    expect(setters.setSearching).toHaveBeenCalledWith(true)
    expect(setters.setSearching).toHaveBeenLastCalledWith(false)
  })

  it('单源搜索：按来源调用对应 API，并上屏结果', async () => {
    const api = makeApi()
    window.electronAPI = api
    const { result, setters } = setup({ source: 'qq' })
    await act(async () => {
      await result.current.doSearch('晴天', 'qq')
    })
    expect(api.qqSearch).toHaveBeenCalled()
    expect(setters.setSearchResults).toHaveBeenLastCalledWith([{ key: 'qq:1', title: 'QQ 结果' }])
    expect(setters.setSearchErr).toHaveBeenCalledWith('')
    expect(setters.setSearching).toHaveBeenLastCalledWith(false)
  })

  it('单源搜索空结果给出“没有找到相关歌曲”', async () => {
    window.electronAPI = makeApi({ qqSearch: vi.fn(async () => ({ ok: true, list: [] })) })
    const { result, setters } = setup({ source: 'qq' })
    await act(async () => {
      await result.current.doSearch('不存在', 'qq')
    })
    expect(setters.setSearchErr).toHaveBeenLastCalledWith('没有找到相关歌曲')
  })

  it('全源搜索只查已登录官方源，并合并落雪四平台', async () => {
    const api = makeApi()
    window.electronAPI = api
    const { result, setters } = setup({ statuses: { qq: { loggedIn: true }, netease: { loggedIn: false } } })
    await act(async () => {
      await result.current.handleGlobalSearch(null, '晴天')
    })
    const last = setters.setSearchResults.mock.calls.at(-1)?.[0] ?? []
    expect(api.qqSearch).toHaveBeenCalled()
    expect(api.neteaseSearch).not.toHaveBeenCalled()
    expect(api.lxSearch).toHaveBeenCalledTimes(4)
    expect(last.map((x) => x.__source)).toEqual(expect.arrayContaining(['qq', 'lx']))
    expect(last.some((x) => x.key === 'lx:tx:1')).toBe(true)
    expect(setters.setSearching).toHaveBeenLastCalledWith(false)
  })

  it('清空搜索会取消会话、复位 token 与输入框', () => {
    const api = makeApi()
    window.electronAPI = api
    const { result, setters, searchTokenRef } = setup()
    act(() => result.current.clearGlobalSearch())
    expect(searchTokenRef.current).toBeGreaterThan(0)
    expect(setters.setKeyword).toHaveBeenCalledWith('')
    expect(setters.setSearchResults).toHaveBeenCalledWith([])
    expect(setters.setSearching).toHaveBeenCalledWith(false)
  })

  it('历史词搜索会同步输入框并触发全源搜索', async () => {
    const api = makeApi()
    window.electronAPI = api
    const { result, setters } = setup({ keyword: '' })
    await act(async () => {
      result.current.runSearchFromHistory('夜曲')
    })
    expect(setters.setKeyword).toHaveBeenCalledWith('夜曲')
    expect(setters.setNav).toHaveBeenCalledWith('all')
    expect(api.lxSearch).toHaveBeenCalledTimes(4)
  })
})
