import test from 'node:test'
import assert from 'node:assert/strict'

test('mediaCors：本地源直接放行，在线源走主进程探测并按 origin 缓存', async () => {
  const prevWindow = globalThis.window
  let calls = 0
  globalThis.window = {
    electronAPI: {
      media: {
        checkMediaCors: async (url) => {
          calls += 1
          assert.match(url, /^https:\/\/audio\.example\.com\//)
          return { ok: true, allow: true }
        },
      },
    },
  }
  try {
    const { canUseWebAudio } = await import('../src/lib/mediaCors.js?test=allow')
    assert.equal(await canUseWebAudio('local-audio:///C%3A%5CMusic%5Ca.flac'), true)
    assert.equal(await canUseWebAudio('blob:http://127.0.0.1/abc'), true)
    assert.equal(await canUseWebAudio('https://audio.example.com/a.mp3'), true)
    assert.equal(await canUseWebAudio('https://audio.example.com/b.mp3'), true)
    assert.equal(calls, 1)
  } finally {
    globalThis.window = prevWindow
  }
})

test('mediaCors：探测失败或被拒绝时不接管 Web Audio', async () => {
  const prevWindow = globalThis.window
  let mode = 'deny'
  globalThis.window = {
    electronAPI: {
      media: {
        checkMediaCors: async () => {
          if (mode === 'throw') throw new Error('offline')
          return { ok: true, allow: false }
        },
      },
    },
  }
  try {
    const { canUseWebAudio } = await import('../src/lib/mediaCors.js?test=deny')
    assert.equal(await canUseWebAudio('https://audio.example.org/a.mp3'), false)
    mode = 'throw'
    assert.equal(await canUseWebAudio('https://audio.example.org/b.mp3'), false)
  } finally {
    globalThis.window = prevWindow
  }
})
