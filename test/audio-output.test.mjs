import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareAudioOutput } from '../src/lib/audioOutput.js'

function makeAudio() {
  return {
    crossOrigin: '',
    removed: 0,
    removeAttribute(name) {
      if (name === 'crossorigin') this.removed += 1
      this.crossOrigin = ''
    },
  }
}

test('prepareAudioOutput：未接管 Web Audio 时原样返回，不探测', async () => {
  const audio = makeAudio()
  let probed = 0
  const out = await prepareAudioOutput(audio, {
    url: 'https://cdn.example.com/a.mp3',
    eqActive: false,
    canUseWebAudio: async () => {
      probed += 1
      return true
    },
  })
  assert.equal(out, audio)
  assert.equal(probed, 0)
  assert.equal(audio.crossOrigin, '')
})

test('prepareAudioOutput：本地源清掉 crossorigin，不探测', async () => {
  const audio = makeAudio()
  let probed = 0
  const out = await prepareAudioOutput(audio, {
    url: 'file:///a.mp3',
    isLocal: false,
    eqActive: true,
    canUseWebAudio: async () => {
      probed += 1
      return false
    },
  })
  assert.equal(out, audio)
  assert.equal(audio.removed, 1)
  assert.equal(probed, 0)
})

test('prepareAudioOutput：在线源支持 CORS 时设置 anonymous', async () => {
  const audio = makeAudio()
  const out = await prepareAudioOutput(audio, {
    url: 'https://cdn.example.com/a.mp3',
    eqActive: true,
    canUseWebAudio: async () => true,
  })
  assert.equal(out, audio)
  assert.equal(audio.crossOrigin, 'anonymous')
})

test('prepareAudioOutput：在线源不支持 CORS 时拆 EQ、提示并返回新元素', async () => {
  const audio = makeAudio()
  const replacement = makeAudio()
  let tornDown = null
  let toast = ''
  const out = await prepareAudioOutput(audio, {
    url: 'https://cdn.example.com/a.mp3',
    eqActive: true,
    canUseWebAudio: async () => false,
    teardownEq: (value) => {
      tornDown = value
    },
    onEqUnsupported: () => {
      toast = 'eq-off'
    },
    getAudio: () => replacement,
  })
  assert.equal(out, replacement)
  assert.equal(tornDown, false)
  assert.equal(toast, 'eq-off')
})

test('prepareAudioOutput：EQ 开启但缺少探测函数时保留原元素，不误拆', async () => {
  const audio = makeAudio()
  let tornDown = 0
  const out = await prepareAudioOutput(audio, {
    url: 'https://cdn.example.com/a.mp3',
    eqActive: true,
    teardownEq: () => {
      tornDown += 1
    },
  })
  assert.equal(out, audio)
  assert.equal(tornDown, 0)
  assert.equal(audio.crossOrigin, '')
})

test('prepareAudioOutput：探测后令牌失效返回 null，不拆 EQ', async () => {
  const audio = makeAudio()
  let tornDown = 0
  const out = await prepareAudioOutput(audio, {
    url: 'https://cdn.example.com/a.mp3',
    eqActive: true,
    canUseWebAudio: async () => false,
    isStale: () => true,
    teardownEq: () => {
      tornDown += 1
    },
  })
  assert.equal(out, null)
  assert.equal(tornDown, 0)
})
