import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import useLyrics from '../../src/hooks/useLyrics.js'

const track = {
  key: 'qq:song-1',
  source: 'qq',
  mid: 'song-1',
  title: '晴天',
  artist: '周杰伦',
  duration: 240,
}

function setup({ api = null, current = track, showLyricDialog = false, desktopLyrics = false } = {}) {
  if (api) window.electronAPI = { openAudioFiles: vi.fn(), ...api }
  const setShowLyricDialog = vi.fn()
  const hook = renderHook(() =>
    useLyrics({
      current,
      lyricOffset: 0,
      view: 'browse',
      lyricRef: { current: null },
      desktopLyrics,
      isPlaying: false,
      showLyricDialog,
      setShowLyricDialog,
      theme: 'light',
    }),
  )
  return { ...hook, setShowLyricDialog }
}

afterEach(() => {
  delete window.electronAPI
})

describe('useLyrics', () => {
  it('自动加载 QQ 歌词，切歌后旧歌词不残留', async () => {
    window.electronAPI = {
      openAudioFiles: vi.fn(),
      qqLyric: vi.fn(async () => ({
        ok: true,
        lyric: '[00:01.00]第一句\n[00:03.00]第二句',
        trans: '[00:01.00]First\n[00:03.00]Second',
      })),
    }
    const { result, rerender } = setup({ current: track })
    await waitFor(() => expect(result.current.lyrics).toHaveLength(2))
    expect(result.current.lyrics[0]).toMatchObject({ text: '第一句', trans: 'First' })
    rerender()
    expect(result.current.lyrics).toHaveLength(2)
  })

  it('接口失败时清空歌词，不保留上一首', async () => {
    window.electronAPI = {
      openAudioFiles: vi.fn(),
      qqLyric: vi.fn(async () => ({ ok: false, msg: '无歌词' })),
    }
    const { result } = setup()
    await waitFor(() => expect(result.current.lyrics).toEqual([]))
  })

  it('没有 Electron API 时提示改用桌面端', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.loadLocalLyric()
    })
    expect(result.current.lyricMsg).toBe('请在桌面应用中使用本地歌词')
  })

  it('加载本地 .lrc 作为手动歌词，并可用于当前曲目', async () => {
    window.electronAPI = {
      openAudioFiles: vi.fn(),
      openLyricFile: vi.fn(async () => ({
        ok: true,
        name: '晴天.lrc',
        content: '[00:02.00]手写第一句\n[00:04.00]手写第二句',
      })),
    }
    const { result } = setup()
    await act(async () => {
      await result.current.loadLocalLyric()
    })
    expect(result.current.lyricMsg).toBe('已加载本地歌词：晴天.lrc')
    expect(result.current.lyricOverride?.key).toBe(track.key)
    await waitFor(() => expect(result.current.lyrics).toHaveLength(2))
  })

  it('搜索候选：三平台按顺序归并，空词给出提示', async () => {
    window.electronAPI = {
      openAudioFiles: vi.fn(),
      qqSearch: vi.fn(async () => ({ ok: true, list: [{ ...track, mid: 'q1', title: 'QQ 版' }] })),
      neteaseSearch: vi.fn(async () => ({
        ok: true,
        list: [{ ...track, source: 'netease', mid: 'n1', title: '网易版' }],
      })),
      lxSearch: vi.fn(async () => ({ ok: false, list: [] })),
    }
    const { result } = setup()
    await act(async () => {
      await result.current.searchLyricCandidates()
    })
    expect(result.current.lyricCandidates.map((x) => [x.__source, x.title])).toEqual([
      ['qq', 'QQ 版'],
      ['netease', '网易版'],
    ])
    expect(result.current.lyricSearching).toBe(false)

    act(() => result.current.setLyricSearchKw('   '))
    const empty = setup({ current: null })
    await act(async () => {
      await empty.result.current.searchLyricCandidates()
    })
    expect(empty.result.current.lyricMsg).toMatch(/请输入歌名或歌手|没有找到/)
  })

  it('应用候选：旧曲候选被拒绝，当前曲候选拉词后关闭弹窗', async () => {
    window.electronAPI = {
      openAudioFiles: vi.fn(),
      qqLyric: vi.fn(async () => ({ ok: true, lyric: '[00:01.00]候选歌词' })),
      neteaseLyric: vi.fn(async () => ({ ok: true, lyric: '[00:01.00]网易歌词' })),
    }
    const { result, setShowLyricDialog } = setup({ showLyricDialog: true })
    await act(async () => {
      await result.current.applyLyricCandidate({ ...track, __source: 'qq', __trackKey: 'old-key', mid: 'q1' })
    })
    expect(result.current.lyricMsg).not.toBe('歌词已切换')
    expect(result.current.lyricCandidates).toEqual([])

    await act(async () => {
      await result.current.applyLyricCandidate({
        ...track,
        __source: 'netease',
        __trackKey: track.key,
        mid: 'n1',
        title: '网易版',
      })
    })
    expect(result.current.lyricOverride?.lines[0].text).toBe('网易歌词')
    expect(result.current.lyricMsg).toBe('歌词已切换')
    expect(setShowLyricDialog).toHaveBeenCalledWith(false)
  })

  it('重置回自动匹配，清空候选与手动歌词', async () => {
    const { result } = setup()
    act(() => result.current.resetLyricOverride())
    expect(result.current.lyricOverride).toBeNull()
    expect(result.current.lyricCandidates).toEqual([])
    expect(result.current.lyricMsg).toBe('已恢复自动匹配歌词')
  })

  it('歌词未返回时推 loading 包，返回后推真实歌词', async () => {
    /** @type {Array<{ lines: unknown[], loading?: boolean }>} */
    const pushes = []
    /** @type {(value: unknown) => void} */
    let resolveLyric = () => {}
    const pending = new Promise((resolve) => {
      resolveLyric = resolve
    })
    window.electronAPI = {
      openAudioFiles: vi.fn(),
      qqLyric: vi.fn(() => pending),
      desktopLyricsUpdate: vi.fn((/** @type {{ lines: unknown[], loading?: boolean }} */ data) => {
        pushes.push(data)
      }),
    }
    setup({ desktopLyrics: true })
    // 切歌到歌词返回之间是「正在加载」，浮窗不能写成「暂无歌词」
    await waitFor(() => expect(pushes.some((p) => p.loading === true && p.lines.length === 0)).toBe(true))
    await act(async () => {
      resolveLyric({ ok: true, lyric: '[00:01.00]第一句' })
      await pending
    })
    await waitFor(() => {
      const last = pushes.at(-1)
      expect(last?.loading).toBe(false)
      expect(last?.lines).toHaveLength(1)
    })
  })
})
