import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveDetailSource, visibleDetailList, DETAIL_FALLBACK } from '../src/lib/sourceDetail.js'

test('未知下钻 kind 回落到热歌榜而不是空列表', () => {
  const hot = { listId: 'qq-hot', list: [{ key: 'a' }] }
  assert.deepEqual(resolveDetailSource('unknown', { hot }), hot)
  assert.deepEqual(resolveDetailSource('favorite', { favorite: { listId: 'discover-fav', list: [] }, hot }), {
    listId: 'discover-fav',
    list: [],
  })
  assert.deepEqual(resolveDetailSource('unknown', {}), DETAIL_FALLBACK)
})

test('登出/登录失效时下钻列表必须为空，不能复用缓存', () => {
  const source = { listId: 'discover-fav', list: [{ key: 'cached' }] }
  assert.deepEqual(visibleDetailList(source, true), [])
  assert.deepEqual(visibleDetailList(source, false), source.list)
  assert.deepEqual(visibleDetailList(null, false), [])
})
