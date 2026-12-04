import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import useDownloads from '../../src/hooks/useDownloads.js'

const track = (n = 1) => ({ key: `qq:${n}`, title: `第${n}首`, artist: 'A', source: 'qq', mid: `m${n}` })

function setup({ api = null, loaded = true } = {}) {
  if (api) window.electronAPI = { openAudioFiles: vi.fn(), ...api }
  const setToast = vi.fn()
  const persistLocalLibrary = vi.fn()
  const appendToQueue = vi.fn()
  const localLibraryRef = { current: [] }
  const localLibraryLoadedRef = { current: loaded }
  const hook = renderHook(() =>
    useDownloads({
      audioQuality: { qq: 'lossless' },
      localLibraryRef,
      localLibraryLoadedRef,
      persistLocalLibrary,
      setToast,
      appendToQueue,
    }),
  )
  return { ...hook, setToast, persistLocalLibrary, appendToQueue }
}

afterEach(() => {
  delete window.electronAPI
  localStorage.clear()
})

describe('useDownloads', () => {
  it('没有 Electron API 时拒绝下载并提示环境不支持', async () => {
    const { result, setToast } = setup()
    await act(async () => {
      await result.current.downloadTrack(track(1))
    })
    expect(result.current.downloadErr).toBe('当前环境不支持下载')
    expect(setToast).not.toHaveBeenCalled()
  })

  it('本地曲库未加载时拒绝下载并提示', async () => {
    const { result, setToast } = setup({ loaded: false })
    await act(async () => {
      await result.current.downloadTrack(track(1))
    })
    expect(setToast).toHaveBeenCalledWith({ text: '本地曲库正在加载，请稍后再下载' })
  })

  it('下载成功：落本地库、入播放队列、刷新列表并提示试听片段', async () => {
    const api = {
      downloadTrack: vi.fn(async () => ({ ok: true, path: 'D:/Music/a.m4a', name: 'a.m4a', preview: true })),
      listDownloads: vi.fn(async () => [{ path: 'D:/Music/a.m4a', name: 'a.m4a', size: 1 }]),
    }
    const { result, setToast, persistLocalLibrary, appendToQueue } = setup({ api })
    await act(async () => {
      await result.current.downloadTrack(track(1))
    })
    expect(api.downloadTrack).toHaveBeenCalledWith(track(1), 'lossless')
    expect(persistLocalLibrary).toHaveBeenCalledWith([
      expect.objectContaining({ key: 'local:D:/Music/a.m4a', source: 'local', title: '第1首' }),
    ])
    expect(appendToQueue).toHaveBeenCalledWith([expect.objectContaining({ source: 'local' })])
    expect(setToast).toHaveBeenCalledWith(expect.objectContaining({ text: '已下载试听片段：a.m4a' }))
    expect(result.current.downloads).toHaveLength(1)
    expect(result.current.downloading.size).toBe(0)
  })

  it('下载失败记录失败曲目并可重试', async () => {
    let calls = 0
    const api = {
      downloadTrack: vi.fn(async () => {
        calls += 1
        return calls === 1 ? { ok: false, msg: '连接中断' } : { ok: true, path: 'D:/b.mp3', name: 'b.mp3' }
      }),
      listDownloads: vi.fn(async () => []),
    }
    const { result } = setup({ api })
    await act(async () => {
      await result.current.downloadTrack(track(2))
    })
    expect(result.current.downloadErr).toContain('连接中断')
    await act(async () => {
      result.current.retryDownload()
      await Promise.resolve()
    })
    expect(result.current.downloadErr).toBe('')
  })

  it('批量下载去重并跳过本地曲目，全部不可下载时提示', () => {
    const api = {
      downloadTrack: vi.fn(async () => ({ ok: true, path: 'D:/c.mp3', name: 'c.mp3' })),
      listDownloads: vi.fn(),
    }
    const { result, setToast } = setup({ api })
    let count
    act(() => {
      count = result.current.downloadTracks([track(1), track(1), { ...track(3), source: 'local' }])
    })
    expect(count).toBe(1)
    expect(setToast).toHaveBeenCalledWith({ text: '已加入 1 首下载队列，可在下载管理查看进度' })
    act(() => result.current.downloadTracks([]))
    expect(setToast).toHaveBeenLastCalledWith({ text: '没有可下载的在线歌曲' })
  })

  it('进度事件更新百分比与任务状态，取消任务走 API', async () => {
    let progress
    const api = {
      onDownloadProgress: vi.fn((cb) => {
        progress = cb
        return vi.fn()
      }),
      cancelDownload: vi.fn(async () => ({ ok: false, msg: '任务已结束' })),
      downloadTrack: vi.fn(() => new Promise(() => {})),
      listDownloads: vi.fn(async () => []),
    }
    const { result, setToast } = setup({ api })
    act(() => {
      void result.current.downloadTrack(track(1))
    })
    act(() => progress?.({ id: 'qq:1', received: 5, total: 10, state: 'active' }))
    expect(result.current.downloadProgress.get('qq:1')).toBe(50)
    await act(async () => {
      await result.current.cancelDownload('qq:1')
    })
    expect(api.cancelDownload).toHaveBeenCalledWith('qq:1')
    expect(setToast).toHaveBeenCalledWith({ text: '任务已结束' })
    expect(result.current.downloadTasks.get('qq:1')?.state).toBe('cancelling')
  })
})
