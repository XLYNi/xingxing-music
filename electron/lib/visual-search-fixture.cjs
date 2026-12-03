/*
 * 视觉巡检专用的搜索 fixture。
 *
 * 只由 preload 在 XINGXING_FIXTURE=1（scripts/visual-electron.cjs 设置）时挂到
 * sources.lx.lxSearch 上，生产运行不会走到这里。这样 s11 能稳定覆盖多来源、
 * 封面和“加载更多”，而不是把线上搜索的曲目数、CDN 图片写进像素基线。
 */
const COVER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='96'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop stop-color='%2379c8ff'/%3E%3Cstop offset='1' stop-color='%23ffdf58'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='96' height='96' fill='url(%23g)'/%3E%3C/svg%3E"

/** @typedef {{ key: string, mid: string, id: string, title: string, artist: string, album: string, duration: number, image: string, platform: string }} FixtureTrack */

/** @type {Record<string, FixtureTrack[]>} */
const BY_PLATFORM = {
  tx: [
    {
      key: 'lx:tx:visual-tx-1',
      mid: 'visual-tx-1',
      id: 'visual-tx-1',
      title: 'Glass Horizon',
      artist: 'Smoke Artist',
      album: 'Visual Fixture',
      duration: 214,
      image: COVER,
      platform: 'tx',
    },
    {
      key: 'lx:tx:visual-tx-2',
      mid: 'visual-tx-2',
      id: 'visual-tx-2',
      title: 'Lighthouse Signal',
      artist: 'Northbound',
      album: 'Visual Fixture',
      duration: 248,
      image: COVER,
      platform: 'tx',
    },
  ],
  kw: [
    {
      key: 'lx:kw:visual-kw-1',
      mid: 'visual-kw-1',
      id: 'visual-kw-1',
      title: 'Paper Moon',
      artist: 'Smoke Artist',
      album: 'Visual Fixture',
      duration: 196,
      image: COVER,
      platform: 'kw',
    },
    {
      key: 'lx:kw:visual-kw-2',
      mid: 'visual-kw-2',
      id: 'visual-kw-2',
      title: 'Afterglow',
      artist: 'Northbound',
      album: 'Visual Fixture',
      duration: 231,
      image: COVER,
      platform: 'kw',
    },
  ],
}

/**
 * @param {string} [platform]
 * @returns {{ ok: boolean, list: FixtureTrack[], hasMore: boolean, total: number }}
 */
function visualLxSearchFixture(platform = '') {
  const list = platform ? BY_PLATFORM[platform] || [] : [...BY_PLATFORM.tx, ...BY_PLATFORM.kw]
  return { ok: true, list, hasMore: true, total: 40 }
}

module.exports = { visualLxSearchFixture }
