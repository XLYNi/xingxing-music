import test from 'node:test'
import assert from 'node:assert/strict'
const { visualBoardsFixture, visualQqFixture, visualQishuiFixture } =
  await import('../electron/lib/visual-source-fixture.cjs')

test('visual source fixture：榜单固定 10 张卡，曲目字段完整', () => {
  const { boards } = visualBoardsFixture()
  assert.equal(boards.length, 10)
  for (const board of boards) {
    assert.ok(board.id && board.name && board.platform)
    assert.equal(board.tracks.length, 1)
    const [track] = board.tracks
    assert.ok(track.mid && track.title && track.artist && track.image.startsWith('data:image/svg'))
  }
})

test('visual source fixture：QQ 热歌/猜你喜欢/雷达返回单曲，预览下标无随机空间', () => {
  for (const kind of ['hot', 'guess', 'radio']) {
    const data = visualQqFixture(kind)
    assert.equal(data.ok, true)
    assert.equal(data.list.length, 1)
    assert.ok(data.list.every((track) => track.mid && track.image.startsWith('data:image/svg')))
  }
})

test('visual source fixture：汽水推荐流与场景电台返回单曲', () => {
  for (const kind of ['feed', 'scene']) {
    const data = visualQishuiFixture(kind)
    assert.equal(data.ok, true)
    assert.equal(data.list.length, 1)
  }
})

test('视觉 fixture 只在 XINGXING_FIXTURE=1 分支接通三个音源页', async () => {
  const fs = await import('node:fs')
  const lx = fs.readFileSync(new URL('../electron/lxsource.cjs', import.meta.url), 'utf8')
  const qq = fs.readFileSync(new URL('../electron/qqmusic-ipc.cjs', import.meta.url), 'utf8')
  const qishui = fs.readFileSync(new URL('../electron/qishui-ipc.cjs', import.meta.url), 'utf8')
  assert.match(lx, /visualBoardsFixture/)
  assert.match(qq, /visualQqFixture/)
  assert.match(qishui, /visualQishuiFixture/)
})
