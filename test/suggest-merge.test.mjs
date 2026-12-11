import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectSuggest, mergeSuggest } from '../src/lib/suggestMerge.js'

const song = (word, sub = '') => ({ word, type: 'song', sub })

test('轮转合并：靠前的源出满，也不会把后面的源挤没', () => {
  const merged = mergeSuggest(
    [
      { label: 'QQ', list: [song('a1'), song('a2'), song('a3')] },
      { label: '网易', list: [song('b1')] },
      { label: '落雪', list: [song('c1')] },
    ],
    6,
  )
  assert.deepEqual(
    merged.map((item) => item.word),
    ['a1', 'b1', 'c1', 'a2', 'a3'],
  )
  assert.deepEqual(
    merged.slice(0, 3).map((item) => item.src),
    ['QQ', '网易', '落雪'],
  )
})

test('同一个词加同一个类型只留第一条', () => {
  const merged = mergeSuggest(
    [
      { label: 'QQ', list: [song('晴天'), song('晴天', '周杰伦')] },
      { label: '网易', list: [song('晴天'), { word: '晴天', type: 'singer', sub: '' }] },
    ],
    8,
  )
  assert.deepEqual(
    merged.map((item) => `${item.type}:${item.word}:${item.src}`),
    ['song:晴天:QQ', 'singer:晴天:网易'],
  )
})

test('超过上限按轮次截断，不按源截断', () => {
  const merged = mergeSuggest(
    [
      { label: 'QQ', list: [song('a1'), song('a2'), song('a3')] },
      { label: '网易', list: [song('b1'), song('b2'), song('b3')] },
    ],
    4,
  )
  assert.deepEqual(
    merged.map((item) => item.word),
    ['a1', 'b1', 'a2', 'b2'],
  )
})

test('空词不往下发，没有 api 也不炸', async () => {
  assert.deepEqual(await collectSuggest(null, '  '), [])
  assert.deepEqual(await collectSuggest(null, '晴天'), [])
})

test('单源失败或超时只丢自己那一份', async () => {
  const api = {
    qqSuggest: () => new Promise(() => {}),
    neteaseSuggest: async () => ({ ok: true, list: [song('晴天', '周杰伦')] }),
    // 通道不存在：旧版本主进程
  }
  const started = Date.now()
  const merged = await collectSuggest(api, '晴天', { max: 5 })
  assert.deepEqual(
    merged.map((item) => `${item.src}:${item.word}`),
    ['网易:晴天'],
  )
  // QQ 的 700ms 超时必须生效，不能被一个不响应的源拖住整个下拉
  assert.ok(Date.now() - started < 3000)
})

test('谁先回来谁先上屏，后到的源按原顺序补进去', async () => {
  /** @type {(value: unknown) => void} */
  let releaseSlow = () => {}
  const slow = new Promise((resolve) => {
    releaseSlow = resolve
  })
  /** @type {string[][]} */
  const updates = []
  const api = {
    qqSuggest: async () => ({ ok: true, list: [song('晴天')] }),
    neteaseSuggest: () => slow,
  }
  const pending = collectSuggest(api, '晴', {
    max: 5,
    onUpdate: (list) => updates.push(list.map((item) => `${item.src}:${item.word}`)),
  })
  // 只等一个微任务轮回：快源已经出结果，慢源还挂着
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(updates, [['QQ:晴天']])

  releaseSlow({ ok: true, list: [song('情歌')] })
  const merged = await pending
  assert.deepEqual(
    merged.map((item) => `${item.src}:${item.word}`),
    ['QQ:晴天', '网易:情歌'],
  )
  // 后到的源不会把 QQ 挤到后面，也不会重复补发同一批
  assert.deepEqual(updates.at(-1), ['QQ:晴天', '网易:情歌'])
})

test('ok:false 的源被跳过，保留其它源', async () => {
  const api = {
    qqSuggest: async () => ({ ok: false, msg: 'HTTP 403', list: [] }),
    qishuiSuggest: async () => ({ ok: true, list: [song('牵丝戏')] }),
  }
  const merged = await collectSuggest(api, '牵', { max: 5 })
  assert.deepEqual(
    merged.map((item) => `${item.src}:${item.word}`),
    ['汽水:牵丝戏'],
  )
})
