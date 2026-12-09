import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { getGuess, getRadioTrack } from '../electron/qqmusic-recommend.cjs'

/*
 * 覆盖「猜你想听」两条推荐链路的空响应判定：
 * 首屏空壳（200 但 VecSongs/tracks 为空）必须回 ok:false 让前端退避重试；
 * 续拉撞空属于正常的「没有更多」，必须保持 ok:true 交给无限流自己收尾。
 * SDK 通过 deps 参数注入假实现，不经过网络，避免用例受上游波动影响。
 */
const fakeApi = (res) => ({ requestCgi: async () => res })

describe('qq recommend', () => {
  it('雷达首屏空壳当失败，让前端重试', async () => {
    const res = await getGuess(1, 0, 0, [], { api: fakeApi({ body: { VecSongs: null } }) })
    assert.equal(res.ok, false)
    assert.match(res.msg, /雷达推荐/)
  })

  it('雷达有数据时正常返回并算出下一页', async () => {
    const api = fakeApi({
      body: {
        VecSongs: [
          {
            Track: {
              mid: 'm1',
              name: '示例曲',
              singer: [{ name: '歌手' }],
              album: { name: '专辑', mid: 'am1' },
              interval: 180,
            },
          },
        ],
      },
    })
    const res = await getGuess(1, 0, 0, [], { api })
    assert.equal(res.ok, true)
    assert.equal(res.total, 1)
    assert.equal(res.list[0].mid, 'm1')
    assert.equal(res.source, 'radar')
    assert.equal(res.nextPage, 1)
  })

  it('雷达续拉撞空不算错，保持 ok:true', async () => {
    const res = await getGuess(1, 0, 20, ['m1'], { api: fakeApi({ body: { VecSongs: [] } }) })
    assert.equal(res.ok, true)
    assert.equal(res.total, 0)
    assert.equal(res.nextPage, 21)
  })

  it('电台首屏空壳当失败，让前端重试', async () => {
    const res = await getRadioTrack(1, 0, 0, [], { api: fakeApi({ body: { tracks: null } }) })
    assert.equal(res.ok, false)
    assert.match(res.msg, /猜你喜欢/)
  })

  it('电台有数据时正常返回并带上展示名', async () => {
    const api = fakeApi({
      body: { tracks: [{ mid: 'r1', name: '电台曲', singer: '歌手', album: { name: '专辑' } }] },
    })
    const res = await getRadioTrack(1, 0, 0, [], { api })
    assert.equal(res.ok, true)
    assert.equal(res.total, 1)
    assert.equal(res.list[0].mid, 'r1')
    assert.equal(res.source, 'radio')
    assert.equal(res.name, '猜你喜欢')
  })

  it('电台续拉撞空不算错，保持 ok:true', async () => {
    const res = await getRadioTrack(1, 0, 20, ['r1'], { api: fakeApi({ body: { tracks: null } }) })
    assert.equal(res.ok, true)
    assert.equal(res.total, 0)
    assert.equal(res.nextPage, 21)
  })
})
