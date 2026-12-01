import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { normalizePlayUrl } = require('../electron/netease-source.cjs')

test('网易云直链会去掉 authSecret，并保留其它签名参数', () => {
  const out = normalizePlayUrl('http://m701.music.126.net/a.mp3?authSecret=abc&token=xyz&v=1')
  assert.match(out.url, /^https:\/\/m701\.music\.126\.net\/a\.mp3/)
  assert.doesNotMatch(out.url, /authSecret=/)
  assert.match(out.url, /token=xyz/)
  assert.match(out.url, /v=1/)
})

test('网易云直链没有 authSecret 时保持原参数', () => {
  const out = normalizePlayUrl('http://m701.music.126.net/a.mp3?token=xyz')
  assert.equal(out.url, 'https://m701.music.126.net/a.mp3?token=xyz')
})

test('非法 URL 不抛错', () => {
  const out = normalizePlayUrl('not a url')
  assert.equal(out.url, 'not a url')
})
