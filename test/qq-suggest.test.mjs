import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mapSuggest } from '../electron/qqmusic-search.cjs'

/* smartbox 的真实响应结构：四类实体各自一个 bucket，itemlist 里 name/singer 是展示用字段。 */
const fixture = {
  code: 0,
  data: {
    song: {
      itemlist: [
        { name: '牵丝戏', singer: '银临/Aki阿杰' },
        { name: '牵丝戏', singer: '不只中二' },
        { name: '牵挂', singer: '曾沛慈' },
      ],
    },
    singer: { itemlist: [{ name: '牵心琅' }] },
    album: { itemlist: [{ name: '牵丝戏', singer: '银临/Aki阿杰' }] },
    mv: { itemlist: [{ name: '牵手', singer: '苏芮' }] },
  },
}

describe('qq suggest', () => {
  it('单曲优先、同名去重，专辑里的同名不再重复出现', () => {
    assert.deepEqual(mapSuggest(fixture), [
      { word: '牵丝戏', type: 'song', sub: '银临/Aki阿杰' },
      { word: '牵挂', type: 'song', sub: '曾沛慈' },
      { word: '牵心琅', type: 'singer', sub: '歌手' },
      { word: '牵手', type: 'mv', sub: '苏芮' },
    ])
  })

  it('空响应与异常形状不抛错', () => {
    assert.deepEqual(mapSuggest(null), [])
    assert.deepEqual(mapSuggest({}), [])
    assert.deepEqual(mapSuggest({ data: { song: { itemlist: null } } }), [])
    assert.deepEqual(mapSuggest({ data: { song: { itemlist: [null, { name: '' }] } } }), [])
  })

  it('最多只给 8 条', () => {
    const many = { data: { song: { itemlist: Array.from({ length: 12 }, (_, i) => ({ name: `词${i}` })) } } }
    assert.equal(mapSuggest(many).length, 8)
  })
})
