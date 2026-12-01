import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { coverFromUrlCover, mapTrack } = require('../electron/qishui-source.cjs')

test('汽水封面支持协议相对与绝对 URL，纯相对路径不回传', () => {
  const protocolRelative = coverFromUrlCover({
    urls: ['//p.douyinpic.com/obj/a.jpeg'],
    uri: 'obj/a.jpeg',
  })
  assert.match(protocolRelative, /^https:\/\/p\.douyinpic\.com\/obj\/a\.jpeg/)
  assert.match(protocolRelative, /~tplv-.+-crop-center:500:500\.jpg$/)
  assert.equal(
    coverFromUrlCover({ urls: ['https://p.douyinpic.com/obj/a.jpeg?x=1'], uri: 'obj/a.jpeg' }),
    'https://p.douyinpic.com/obj/a.jpeg?x=1',
  )
  assert.equal(coverFromUrlCover({ urls: [''], uri: 'cover.jpg' }), '')
})

test('artist_links 多歌手与 display_info 映射', () => {
  const track = mapTrack({
    id: 123,
    base_info: { name: '测试歌曲', duration_ms: 61000 },
    related_info: {
      artist_links: [{ name: 'A' }, { simple_display_name: 'B' }, { name: '' }],
      album_link: { name: '专辑' },
    },
    display_info: { cover_url: { urls: ['https://p.douyinpic.com/obj/a.jpeg'], uri: 'obj/a.jpeg' } },
  })
  assert.equal(track.mid, '123')
  assert.equal(track.artist, 'A / B')
  assert.equal(track.album, '专辑')
  assert.equal(track.duration, 61)
  assert.equal(track.image, 'https://p.douyinpic.com/obj/a.jpeg')
})
