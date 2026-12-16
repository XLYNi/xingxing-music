import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-persistence-io-'))
process.env.XINGXING_DATA_DIR = dataDir

const persistence = (await import('../electron/store/persistence.cjs')).default

function createIpc() {
  const handles = new Map()
  const listeners = new Map()
  return {
    ipcMain: {
      handle: (channel, fn) => handles.set(channel, fn),
      on: (channel, fn) => listeners.set(channel, fn),
    },
    invoke: (channel, payload) => handles.get(channel)({ sender: {} }, payload),
    emit: (channel, payload) => {
      const event = { sender: {}, returnValue: null }
      listeners.get(channel)(event, payload)
      return event.returnValue
    },
  }
}

test('持久化 IPC：歌单/本地库/播放快照走异步写并能被 flush 收口', async () => {
  try {
    const ipc = createIpc()
    persistence.register(ipc.ipcMain, { isMainContentSender: () => true })

    const playlists = [{ id: 'pl-1', name: '测试歌单', tracks: [], createdAt: 1 }]
    assert.equal((await ipc.invoke('playlists-save', { data: playlists })).ok, true)
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'xx-playlists.json'), 'utf8'))[0].id, 'pl-1')

    const renamed = [{ id: 'pl-1', name: '改名后', tracks: [], createdAt: 1 }]
    // beforeunload 的同步兜底：sendSync → 主进程只把最新歌单收进内存并标记 deferred，不阻塞等落盘。
    const syncRes = ipc.emit('playlists-save-now', { data: renamed })
    assert.equal(syncRes.ok, true)
    assert.equal(syncRes.deferred, true)
    assert.equal(syncRes.persisted, false)
    assert.equal((await persistence.flushPlaylists()).ok, true)
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(dataDir, 'xx-playlists.json'), 'utf8'))[0].name,
      '改名后',
    )

    const library = [{ source: 'local', key: 'local:C:\\Music\\a.mp3', title: 'A', path: 'C:\\Music\\a.mp3' }]
    assert.equal((await ipc.invoke('local-library-save', { data: library })).ok, true)
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(dataDir, 'xx-local-library.json'), 'utf8'))[0].title,
      'A',
    )
    assert.equal((await persistence.flushLocalLibrary()).ok, true)

    const state = { playlist: [], currentIndex: -1, currentTime: 0, volume: 0.5 }
    assert.equal((await ipc.invoke('playback-state-save', { state })).ok, true)
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(dataDir, 'xx-playback-state.json'), 'utf8')).volume,
      0.5,
    )
    assert.equal((await persistence.flushPlaybackState()).ok, true)
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})
