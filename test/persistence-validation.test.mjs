import test from 'node:test'
import assert from 'node:assert/strict'
import persistence from '../electron/store/persistence.cjs'

const { validatePlaylists, validateLocalLibrary } = persistence

test('validatePlaylists：先截断 id 再查重，前缀相同的超长 id 不能落成重复', () => {
  const prefix = 'x'.repeat(128)
  assert.throws(
    () =>
      validatePlaylists([
        { id: prefix + 'A', name: 'a', tracks: [] },
        { id: prefix + 'B', name: 'b', tracks: [] },
      ]),
    /歌单 id 重复/,
  )
})

test('validatePlaylists：id 规范化后保留 128 字符', () => {
  const prefix = 'y'.repeat(128)
  const out = validatePlaylists([{ id: prefix + 'tail', name: 'ok', tracks: [] }])
  assert.equal(out[0].id, prefix)
})

test('validateLocalLibrary：只接受 Windows 盘符绝对路径', () => {
  const base = { source: 'local', key: 'k', title: 't' }
  assert.throws(() => validateLocalLibrary([{ ...base, path: 'music/a.mp3' }]), /绝对盘符路径/)
  assert.throws(() => validateLocalLibrary([{ ...base, path: '\\\\server\\share\\a.mp3' }]), /绝对盘符路径/)
  assert.doesNotThrow(() => validateLocalLibrary([{ ...base, path: 'C:\\music\\a.mp3' }]))
})
