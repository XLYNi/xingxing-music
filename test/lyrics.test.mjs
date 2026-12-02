import test from 'node:test'
import assert from 'node:assert/strict'
import { attachYrc, findLyricIndex, parseYrc, yrcKey } from '../src/hooks/useLyrics.js'
import { parseLrc } from '../src/lib/trackParse.js'

test('歌词：yrc 行与逐字时间解析', () => {
  const lines = parseYrc('[1000,2000](0,500,0)你(500,500,0)好\n[4000,1000](0,1000,0)再 见\n无效行')
  assert.equal(lines.length, 2)
  assert.equal(lines[0].time, 1)
  assert.equal(lines[0].end, 3)
  assert.equal(lines[0].text, '你好')
  assert.deepEqual(
    lines[0].chars.map((c) => [c.text, c.start, c.dur]),
    [
      ['你', 1, 0.5],
      ['好', 1.5, 0.5],
    ],
  )
  assert.equal(lines[1].text, '再 见')
  assert.equal(yrcKey('你 好，世 界！'), '你好世界')
})

test('歌词：yrc 按行合并并保留 LRC 行首时间', () => {
  const lrc = [{ time: 1, text: '你好世界' }]
  const yrc = '[1000,2000](0,1000,0)你好(1000,1000,0)世界'
  const out = attachYrc(lrc, yrc)
  assert.equal(out.length, 1)
  assert.equal(out[0].time, 1)
  assert.equal(out[0].end, 3)
  assert.equal(out[0].chars.length, 2)
})

test('歌词：relative 模式只借字间节奏，不搬绝对时间轴', () => {
  const lrc = [{ time: 10, text: '你好' }]
  const yrc = '[1000,2000](0,500,0)你(500,500,0)好'
  const out = attachYrc(lrc, yrc, { relative: true })
  assert.equal(out[0].time, 10)
  assert.equal(out[0].end, 12)
  assert.deepEqual(
    out[0].chars.map((c) => c.start),
    [10, 10.5],
  )
})

test('歌词：输出时间保持单调递增', () => {
  const lrc = [
    { time: 5, text: '第一句' },
    { time: 3, text: '第二句' },
  ]
  const out = attachYrc(lrc, '[5000,1000](0,1000,0)第一句\n[3000,1000](0,1000,0)第二句')
  assert.ok(out[0].time <= out[1].time)
})

test('歌词：LRC 冒号格式按分钟:秒.百分秒解析，不再误判成小时', () => {
  const lines = parseLrc('[00:12:34]冒号百分秒\n[01:02:03.500]带小时\n[00:05.20]标准')
  assert.deepEqual(
    lines.map((l) => [l.text, l.time]),
    [
      ['标准', 5.2],
      ['冒号百分秒', 12.34],
      ['带小时', 3723.5],
    ],
  )
})

test('歌词：真实 QRC 绝对逐字时间不因相对化而整体前移', () => {
  const lrc = [{ time: 10, text: '你好' }]
  const yrc = '[10000,2000](10200,500,0)你(10700,500,0)好'
  const out = attachYrc(lrc, yrc, { relative: true })
  assert.deepEqual(
    out[0].chars.map((c) => c.start),
    [10.2, 10.7],
  )
})

test('歌词：当前行索引覆盖前奏、边界、最后一句与偏移', () => {
  const lines = [{ time: 1 }, { time: 4 }, { time: 7 }]
  assert.equal(findLyricIndex([], 1), -1)
  assert.equal(findLyricIndex(lines, 0.5), -1)
  assert.equal(findLyricIndex(lines, 1), 0)
  assert.equal(findLyricIndex(lines, 3.99), 0)
  assert.equal(findLyricIndex(lines, 4), 1)
  assert.equal(findLyricIndex(lines, 100), 2)
  assert.equal(findLyricIndex(lines, 0, 1), 0)
  assert.equal(findLyricIndex(lines, 0, -5), -1)
  assert.equal(findLyricIndex(lines, Number.NaN), -1)
})
