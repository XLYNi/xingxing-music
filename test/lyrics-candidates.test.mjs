import test from 'node:test'
import assert from 'node:assert/strict'
import { collectLyricCandidates } from '../src/lib/lyricsCandidates.js'

/** @param {string} title */
const track = (title) => ({ key: `local:${title}`, title, artist: 'A' })

test('歌词候选：按 QQ、网易云、落雪顺序归并并打来源标记', () => {
  const list = collectLyricCandidates(
    {
      qq: { ok: true, list: [track('q1')] },
      ne: { ok: true, list: [track('n1')] },
      lx: { ok: true, list: [track('l1')] },
    },
    'local:q1',
  )
  assert.deepEqual(
    list.map((x) => [x.title, x.__source, x.__trackKey]),
    [
      ['q1', 'qq', 'local:q1'],
      ['n1', 'netease', 'local:q1'],
      ['l1', 'lx', 'local:q1'],
    ],
  )
})

test('歌词候选：各源上限分别为 6/6/8，失败或空结果不占位', () => {
  const list = collectLyricCandidates(
    {
      qq: { ok: false, list: [track('q')] },
      ne: { ok: true, list: Array.from({ length: 8 }, (_, i) => track(`n${i}`)) },
      lx: { ok: true, list: Array.from({ length: 10 }, (_, i) => track(`l${i}`)) },
    },
    'key',
  )
  assert.equal(list.filter((x) => x.__source === 'qq').length, 0)
  assert.equal(list.filter((x) => x.__source === 'netease').length, 6)
  assert.equal(list.filter((x) => x.__source === 'lx').length, 8)
  assert.equal(list[0].title, 'n0')
  assert.equal(list.at(-1).title, 'l7')
})

test('歌词候选：没有结果时返回空数组', () => {
  assert.deepEqual(collectLyricCandidates({}, undefined), [])
  assert.deepEqual(collectLyricCandidates({ qq: null, ne: null, lx: null }, 'k'), [])
})

test('歌词候选：复制曲目对象，不把来源字段写回原对象', () => {
  const original = track('origin')
  const list = collectLyricCandidates({ qq: { ok: true, list: [original] } }, 'origin-key')
  assert.equal(list.length, 1)
  assert.notEqual(list[0], original)
  assert.equal('__source' in original, false)
  assert.equal('__trackKey' in original, false)
})
