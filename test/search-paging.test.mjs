/*
 * 搜索分页与去重的回归测试。
 * 锁住三件事：同一平台同曲目跨页只出现一次；单页上限小于 20 的源不会被误判成没有更多；
 * hasMore/total 缺省时才退回「满一页就算有更多」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { SEARCH_PAGE_SIZE, hasNextPage, mergeUnique, resultKey } from '../src/lib/searchPaging.js'

test('resultKey 优先用平台曲目 id，缺 id 时退回标题@歌手', () => {
  assert.equal(resultKey({ __source: 'lx', platform: 'qq', mid: '001' }), 'lx|qq|001')
  assert.equal(
    resultKey({ __source: 'lx', platform: 'netease', title: '夜曲', artist: '周杰伦' }),
    'lx|netease|夜曲@周杰伦',
  )
  assert.equal(resultKey(null), '||@')
})

test('mergeUnique 保留首次出现，丢掉跨页重复', () => {
  const a = { __source: 'lx', platform: 'qq', mid: '1', title: 'A' }
  const b = { __source: 'lx', platform: 'qq', mid: '2', title: 'B' }
  const dupA = { __source: 'lx', platform: 'qq', mid: '1', title: 'A' }
  assert.deepEqual(mergeUnique([a, b, dupA]), [a, b])
})

test('两个来源的同名曲目不算重复', () => {
  const lx = { __source: 'lx', platform: 'qq', mid: '1' }
  const official = { __source: 'qq', platform: 'qq', mid: '1' }
  assert.equal(mergeUnique([lx, official]).length, 2)
})

test('hasNextPage 优先信接口给的三态', () => {
  assert.equal(hasNextPage({ hasMore: true, total: 0 }, 1, 0), true)
  assert.equal(hasNextPage({ hasMore: false, total: 999 }, 1, 20), false)
})

test('hasNextPage 用 total 判定，覆盖单页上限小于 20 的源', () => {
  assert.equal(hasNextPage({ total: 15 }, 1, 10), true)
  assert.equal(hasNextPage({ total: 10 }, 1, 10), false)
})

test('hasNextPage 用累计覆盖条数判断末页与空页', () => {
  // 第 2 页从 offset=20 开始，返回到第 25 条即覆盖完 total，不应再翻页。
  assert.equal(hasNextPage({ total: 25 }, 2, 5), false)
  // 第 2 页返回 10 条仍未覆盖 total=35，仍可继续。
  assert.equal(hasNextPage({ total: 35 }, 2, 10), true)
  // 空页说明已经到底。
  assert.equal(hasNextPage({ total: 25 }, 3, 0), false)
  assert.equal(hasNextPage({}, 2, 0), false)
})

test('hasNextPage 无 total 时只在满一页才认为有更多', () => {
  assert.equal(hasNextPage({}, 1, SEARCH_PAGE_SIZE), true)
  assert.equal(hasNextPage({}, 1, SEARCH_PAGE_SIZE - 1), false)
})
