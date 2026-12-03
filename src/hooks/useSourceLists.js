import { useEffect, useMemo } from 'react'
import { withListKey } from '../lib/trackUtils.js'
import { toOnlineTrack } from '../lib/trackParse.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').SearchTrack} SearchTrack */
/** @typedef {import('../types/models').FeedBoard} FeedBoard */
/** @typedef {import('../types/models').DetailList} DetailList */
/** @typedef {import('../types/models').DiscoverState} DiscoverState */

/** @param {unknown} v @returns {Record<string, unknown>[]} */
const listOf = (v) => /** @type {Record<string, unknown>[]} */ (Array.isArray(v) ? v : [])
/** @param {unknown} list @param {string} src @returns {Track[]} */
const conv = (list, src) =>
  /** @type {Track[]} */ (
    listOf(list)
      .map((item) => toOnlineTrack(item, src))
      .filter(Boolean)
  )

/**
 * @typedef {Object} SourceListsArgs
 * @property {string} nav
 * @property {SearchTrack[]} searchResults
 * @property {Track[] | null} lxHot
 * @property {string | null} [lxPlatform]
 * @property {FeedBoard[] | null} lxToplists
 * @property {FeedBoard[] | null} lxThemes
 * @property {DiscoverState} discover
 * @property {DetailList | null} detailList
 * @property {(next: DetailList | null) => void} changeDetail
 * @property {import('react').MutableRefObject<Record<string, Track[]>>} contextListsRef
 */

/*
 * 把 SourcePage 的列表派生、落雪榜单下钻和播放上下文登记收进领域 hook。组件只负责渲染；列表 key / listId 与 contextListsRef 的映射集中在一处，避免四处漂移。
 */
/** @param {SourceListsArgs} args */
export default function useSourceLists({
  nav,
  searchResults,
  lxHot,
  lxPlatform,
  lxToplists,
  lxThemes,
  discover,
  detailList,
  changeDetail,
  contextListsRef,
}) {
  // 每种源单独 memo。之前依赖整个 discover，任一卡片回填都会把另外 14 张列表全部重算。
  // 所有卡片/详情统一加 list 前缀，和 contextListsRef 的 listId 一一对应。
  const searchTracks = useMemo(() => withListKey(conv(searchResults, nav), nav), [searchResults, nav])
  const hotTracks = useMemo(
    () =>
      withListKey(
        (Array.isArray(lxHot) ? lxHot : [])
          .filter((item) => !lxPlatform || item.platform === lxPlatform)
          .map((item) => toOnlineTrack(item, 'lx'))
          .filter(Boolean),
        'lxhot',
      ),
    [lxHot, lxPlatform],
  )
  const shownBoards = useMemo(
    () =>
      (Array.isArray(lxToplists) ? lxToplists : []).filter(
        (b) => b && (!lxPlatform || b.platform === lxPlatform),
      ),
    [lxToplists, lxPlatform],
  )
  const shownThemes = useMemo(
    () => (lxPlatform ? [] : Array.isArray(lxThemes) ? lxThemes : []),
    [lxThemes, lxPlatform],
  )
  const favTracks = useMemo(
    () => withListKey(discover.favorite?.ok ? conv(discover.favorite.list, 'qq') : [], 'discover-fav'),
    [discover.favorite],
  )
  const qqHotTracks = useMemo(
    () => withListKey(discover.hot?.ok ? conv(discover.hot.list, 'qq') : [], 'qq-hot'),
    [discover.hot],
  )
  const recTracks = useMemo(
    () => withListKey(discover.recommend?.ok ? conv(discover.recommend.list, 'qq') : [], 'discover-rec'),
    [discover.recommend],
  )
  const radioTracks = useMemo(
    () => withListKey(discover.radio?.ok ? conv(discover.radio.list, 'qq') : [], 'discover-radio'),
    [discover.radio],
  )
  const neFavTracks = useMemo(
    () =>
      withListKey(
        discover.neteaseFavorite?.ok ? conv(discover.neteaseFavorite.list, 'netease') : [],
        'netease-fav',
      ),
    [discover.neteaseFavorite],
  )
  const neHeartTracks = useMemo(
    () =>
      withListKey(
        discover.neteaseHeartbeat?.ok ? conv(discover.neteaseHeartbeat.list, 'netease') : [],
        'netease-heartbeat',
      ),
    [discover.neteaseHeartbeat],
  )
  const neRoamTracks = useMemo(
    () =>
      withListKey(
        discover.neteaseRoaming?.ok ? conv(discover.neteaseRoaming.list, 'netease') : [],
        'netease-roaming',
      ),
    [discover.neteaseRoaming],
  )
  const neRadarTracks = useMemo(
    () =>
      withListKey(
        discover.neteaseRadar?.ok ? conv(discover.neteaseRadar.list, 'netease') : [],
        'netease-radar',
      ),
    [discover.neteaseRadar],
  )
  const qsLikedTracks = useMemo(
    () =>
      withListKey(discover.qishuiLiked?.ok ? conv(discover.qishuiLiked.list, 'qishui') : [], 'qishui-liked'),
    [discover.qishuiLiked],
  )
  const qsRecentTracks = useMemo(
    () =>
      withListKey(
        discover.qishuiRecent?.ok ? conv(discover.qishuiRecent.list, 'qishui') : [],
        'qishui-recent',
      ),
    [discover.qishuiRecent],
  )
  const qsFeedTracks = useMemo(
    () => withListKey(discover.qishuiFeed?.ok ? conv(discover.qishuiFeed.list, 'qishui') : [], 'qishui-feed'),
    [discover.qishuiFeed],
  )
  const qsSceneTracks = useMemo(
    () =>
      withListKey(discover.qishuiScene?.ok ? conv(discover.qishuiScene.list, 'qishui') : [], 'qishui-scene'),
    [discover.qishuiScene],
  )
  /*
   * 落雪榜单与主题歌单下钻不能只依赖打开时的 tracks 快照。数据刷新后按
   * detailList.listId 从当前的 lxToplists / lxThemes 重新派生；只有列表已被
   * 移除时才退回快照，保证页面不空白。
   */
  const lxDetailTracks = useMemo(() => {
    if (!detailList || (detailList.kind !== 'lx-board' && detailList.kind !== 'lx-theme')) return null
    const source =
      detailList.kind === 'lx-board'
        ? (Array.isArray(lxToplists) ? lxToplists : []).find(
            (b) => b && String(b.id) === String(detailList.listId).replace('lx-board-', ''),
          )
        : (Array.isArray(lxThemes) ? lxThemes : []).find(
            (t) => t && String(t.id) === String(detailList.listId).replace('lx-theme-', ''),
          )
    if (!source) return null
    const listId = detailList.listId
    if (!listId) return null
    return withListKey(
      listOf(source.tracks)
        .map((t) => toOnlineTrack(t, 'lx'))
        .filter(Boolean),
      listId,
    )
  }, [detailList, lxToplists, lxThemes])
  /*
   * 榜单/主题卡片的 onOpen 必须引用稳定：EntryCard 是 memo，onOpen 每次都新建的话 memo 立刻失效，29 张卡片的 props
   * 全部变化 —— 切页、还有常驻实例的每次 App 渲染都要把 29 张卡重排一遍。这里连同 tracks/cover 一起预先算好，只在数据本身变化时重建。
   */
  const lxBoardCards = useMemo(
    () =>
      shownBoards.map((board) => {
        // 卡片只取第一张有封面的曲目；榜首偶尔缺图时不能整张卡退回灰音符。
        // 整榜 200–500 首的归一化仍推迟到点开时，别在首屏把 29 张榜全 map 一遍。
        const firstRaw = listOf(board.tracks).find((t) => t?.image) || listOf(board.tracks)[0]
        const first = toOnlineTrack(firstRaw, 'lx')
        const count = listOf(board.tracks).length
        const listId = 'lx-board-' + board.id
        const open = () => {
          const tracks = withListKey(
            listOf(board.tracks)
              .map((t) => toOnlineTrack(t, 'lx'))
              .filter(Boolean),
            listId,
          )
          changeDetail({
            kind: 'lx-board',
            title: board.name,
            sub: `${board.sub} · 共 ${tracks.length} 首`,
            listId,
            tracks,
          })
        }
        return { board, count, cover: first?.image, open }
      }),
    [shownBoards, changeDetail],
  )
  const lxThemeCards = useMemo(
    () =>
      shownThemes.map((theme) => {
        const firstRaw = listOf(theme.tracks).find((t) => t?.image) || listOf(theme.tracks)[0]
        const first = toOnlineTrack(firstRaw, 'lx')
        const count = listOf(theme.tracks).length
        const listId = 'lx-theme-' + theme.id
        const open = () => {
          const tracks = withListKey(
            listOf(theme.tracks)
              .map((t) => toOnlineTrack(t, 'lx'))
              .filter(Boolean),
            listId,
          )
          changeDetail({
            kind: 'lx-theme',
            title: theme.title,
            sub: `${theme.sub} · 共 ${tracks.length} 首`,
            listId,
            tracks,
          })
        }
        return { theme, count, cover: first?.image, open }
      }),
    [shownThemes, changeDetail],
  )
  // 播放上下文列表在 effect（commit 之后）登记，避免在渲染期写 ref。
  // 读取方都是点击类事件，时序不受影响。
  useEffect(() => {
    const ref = contextListsRef.current
    ref[nav] = searchTracks
    ref.lxhot = hotTracks
    ref['discover-fav'] = favTracks
    ref['qq-hot'] = qqHotTracks
    ref['discover-rec'] = recTracks
    ref['discover-radio'] = radioTracks
    ref['netease-fav'] = neFavTracks
    ref['netease-heartbeat'] = neHeartTracks
    ref['netease-roaming'] = neRoamTracks
    ref['netease-radar'] = neRadarTracks
    ref['qishui-liked'] = qsLikedTracks
    ref['qishui-recent'] = qsRecentTracks
    ref['qishui-feed'] = qsFeedTracks
    ref['qishui-scene'] = qsSceneTracks
    // 落雪榜单/主题歌单的曲目随数据源刷新，优先登记实时派生列表
    if (
      detailList &&
      (detailList.kind === 'lx-board' || detailList.kind === 'lx-theme') &&
      detailList.listId
    ) {
      ref[detailList.listId] = lxDetailTracks || detailList.tracks || []
    }
  }, [
    nav,
    searchTracks,
    hotTracks,
    favTracks,
    qqHotTracks,
    recTracks,
    radioTracks,
    neFavTracks,
    neHeartTracks,
    neRoamTracks,
    neRadarTracks,
    qsLikedTracks,
    qsRecentTracks,
    qsFeedTracks,
    qsSceneTracks,
    contextListsRef,
    detailList,
    lxDetailTracks,
  ])

  return {
    searchTracks,
    hotTracks,
    shownBoards,
    shownThemes,
    favTracks,
    qqHotTracks,
    recTracks,
    radioTracks,
    neFavTracks,
    neHeartTracks,
    neRoamTracks,
    neRadarTracks,
    qsLikedTracks,
    qsRecentTracks,
    qsFeedTracks,
    qsSceneTracks,
    lxDetailTracks,
    lxBoardCards,
    lxThemeCards,
  }
}
