/*
 * 视觉巡检专用的音源页 fixture。
 *
 * 只在 XINGXING_FIXTURE=1 时由主进程 IPC 分支调用，生产运行不会走到。
 * 落雪榜单 / QQ 热歌 / 汽水推荐都依赖线上接口，曲目数与封面会变；这里用固定
 * 曲目和 data: SVG 封面，让 s28-s30 的像素基线可复现。
 */
const COVER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='300'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop stop-color='%2379c8ff'/%3E%3Cstop offset='1' stop-color='%23ffdf58'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='300' height='300' fill='url(%23g)'/%3E%3C/svg%3E"

const NAMES = ['晨雾', '潮汐', '纸月', '远岸', '星河', '回声', '白昼', '夜航', '微风', '山谷']
const ARTISTS = ['Smoke Artist', 'Northbound', 'Glass Echo']

/** @param {number} i @param {string} platform */
function track(i, platform) {
  return {
    platform,
    mid: `visual-${platform}-${i + 1}`,
    title: NAMES[i % NAMES.length],
    artist: ARTISTS[i % ARTISTS.length],
    image: COVER,
    duration: 180 + i * 7,
    musicInfo: { platform, id: `visual-${platform}-${i + 1}` },
  }
}

/** 落雪页：10 张固定榜单卡，覆盖两行栅格。 */
function visualBoardsFixture() {
  const platforms = ['wy', 'kg', 'tx', 'kw']
  const boards = NAMES.map((name, i) => ({
    id: `visual-board-${i + 1}`,
    name: `${name}榜`,
    platform: platforms[i % platforms.length],
    sub: `更新${i + 1}首 · 20 首`,
    tracks: [track(i, platforms[i % platforms.length])],
  }))
  return { ok: true, boards, cached: false, msg: '' }
}

/** QQ 页：热歌 / 猜你喜欢 / 雷达推荐都用固定曲目。
 *
 * 推荐卡会从池里随机挑一首做预览，池只有一首才能保证每次截图一致；
 * 卡片本身一次只展示一首，缩成一曲不改变版式。
 * @param {'hot'|'guess'|'radio'} kind
 */
function visualQqFixture(kind) {
  const list = [
    {
      mid: `visual-qq-${kind}-1`,
      title: NAMES[0],
      artist: ARTISTS[0],
      album: 'Visual Fixture',
      duration: 190,
      image: COVER,
    },
  ]
  if (kind === 'hot') return { ok: true, name: '巅峰榜·热歌', total: 300, list }
  return {
    ok: true,
    total: list.length,
    list,
    source: kind === 'guess' ? 'radar' : 'radio',
    name: '猜你喜欢',
    startPage: 0,
    nextPage: 1,
  }
}

/** 汽水页：推荐流与场景电台各一曲，封面固定。
 *
 * 同 QQ 推荐卡：池保持单曲，避免随机预览下标让基线漂移。
 * @param {'feed'|'scene'} kind
 */
function visualQishuiFixture(kind) {
  const list = [
    {
      mid: `visual-qishui-${kind}-1`,
      title: NAMES[0],
      artist: ARTISTS[0],
      album: 'Visual Fixture',
      duration: 200,
      image: COVER,
    },
  ]
  return { ok: true, list, total: list.length, hasMore: true }
}

module.exports = { visualBoardsFixture, visualQqFixture, visualQishuiFixture }
