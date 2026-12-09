import { ContentHead, Empty } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import { LX_PLATFORMS, SOURCE_NAME, baseKey, trackUid } from '../lib/trackUtils.js'
import SegLiquid from '../ui/SegLiquid.jsx'
import TrackRow from '../components/TrackRow.jsx'
import useSourceLists from '../hooks/useSourceLists.js'
import QishuiDiscoverSection from './QishuiDiscoverSection.jsx'
import QqDiscoverSection from './QqDiscoverSection.jsx'
import NeteaseDiscoverSection from './NeteaseDiscoverSection.jsx'
import LxHomeSection from './LxHomeSection.jsx'
import { totalOf, qishuiLikedSub, sourceHomeScroller } from '../lib/sourcePageUtils.js'
import { resolveDetailSource, visibleDetailList } from '../lib/sourceDetail.js'
import { ElectronAPI } from '../lib/trackUtils.js'
import { useCallback, useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import {
  usePlayerState,
  usePlayerActions,
  useSearch,
  useExplore,
  useNavigation,
  useAccount,
  useAppActions,
} from '../ui/AppContexts.jsx'
/** @typedef {import('../types/models').DetailList} DetailList */
/** @typedef {import('../types/models').Track} Track */
export default function SourcePage() {
  const { current, isPlaying } = usePlayerState()
  const {
    contextListsRef,
    nextTrack,
    onTrackContext,
    onTrackDouble,
    onTrackPlay,
    prevTrack,
    togglePlay,
    onDragStartStable,
    onDragEndStable,
  } = usePlayerActions()
  const { detailList, setDetailList, nav } = useNavigation()
  const { doSearch, keyword, resetSearch, searchErr, searchResults, searching } = useSearch()
  const {
    discover,
    loadLxHot,
    loadLxThemes,
    lxHot,
    lxHotLoading,
    lxPlatform,
    lxRefreshing,
    lxThemes,
    lxThemesLoading,
    lxToplists,
    lxUpdatedAt,
    refreshLx,
    setLxPlatform,
  } = useExplore()
  const { startLogin, statuses } = useAccount()
  const { setToast } = useAppActions()

  // 登录态还是一次都没回来（启动头几百毫秒）：账号态卡片走骨架，不能先把「扫码登录后可查看」画出来、再翻成「共 374 首」。
  // ready === undefined 视作「已就绪」，兼容没有这个字段的旧状态对象。
  const qqPending = statuses.qq?.ready === false
  const nePending = statuses.netease?.ready === false
  const qsPending = statuses.qishui?.ready === false
  // 账号态卡片的加载态：登录态未知，或者已登录但歌单还没回来 → 骨架。
  // 只有「确认没登录」才配显示「扫码登录后可查看」，否则会先亮登录提示再翻成曲目数。
  /** @param {'qq' | 'netease' | 'qishui'} src @param {string} key */
  const feedPending = (src, key) => {
    const st = /** @type {{ ready?: boolean, loggedIn?: boolean }} */ (statuses[src] || {})
    return st.ready === false || (!!st.loggedIn && discover[key] == null)
  }

  // 汽水官方「不感兴趣」：回传歌曲 id + 歌手给算法做负反馈。
  const handleQishuiDislike = useCallback(
    (/** @type {Track} */ track) => {
      if (!track) return
      const api = ElectronAPI()
      if (!api?.qishuiDislike) return
      api
        .qishuiDislike(track.mid || track.id)
        .then((/** @type {{ ok?: boolean, msg?: string }} */ res) => {
          setToast?.({ text: res?.ok ? '已减少此类推荐' : res?.msg || '操作失败' })
        })
        .catch(() => setToast?.({ text: '操作失败，请重试' }))
    },
    [setToast],
  )
  /* 打开/关闭歌单详情时，用同一个 .content 做 View Transition：旧内容向上淡出、新内容从下方 10px 淡入；关闭反向。只动透明度和位移，不给内容层叠玻璃，也不做卡片飞入。 */
  const swapTokenRef = useRef(0)
  // 打开详情前记住首页滚动位置；Home 卸载重建后，返回时一次性还原。
  const homeScrollRef = useRef(/** @type {{ nav: string, top: number } | null} */ (null))
  const restoreHomeScrollRef = useRef(false)
  const changeDetail = useCallback(
    (/** @type {DetailList | null} */ next) => {
      if (next) {
        const home = sourceHomeScroller()
        if (home) {
          homeScrollRef.current = { nav, top: home.scrollTop || 0 }
          restoreHomeScrollRef.current = false
        }
      } else if (homeScrollRef.current) {
        restoreHomeScrollRef.current = true
      }
      const root = document.documentElement
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
      if (!document.startViewTransition || reduce) {
        setDetailList(next)
        return
      }
      const token = ++swapTokenRef.current
      root.dataset.sourceSwap = next ? 'open' : 'close'
      const finish = () => {
        if (swapTokenRef.current === token) delete root.dataset.sourceSwap
      }
      try {
        const vt = document.startViewTransition(() => {
          flushSync(() => setDetailList(next))
        })
        vt.finished.catch(() => {}).finally(finish)
      } catch {
        finish()
        setDetailList(next)
      }
    },
    [nav, setDetailList],
  )

  // 返回首页后，在 DOM 提交阶段还原滚动位置：必须用 layout effect，放到 rAF 会让用户先看到一帧“跳回顶部”，再突然落到原位置。
  useLayoutEffect(() => {
    if (detailList || !restoreHomeScrollRef.current) return
    const saved = homeScrollRef.current
    restoreHomeScrollRef.current = false
    homeScrollRef.current = null
    if (!saved || saved.nav !== nav) return
    const home = sourceHomeScroller()
    if (home) home.scrollTop = saved.top
  }, [detailList, nav])
  // 列表派生、落雪下钻、播放上下文登记都收进 useSourceLists，组件只负责渲染。
  const {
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
  } = useSourceLists({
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
  })

  // 卡片点开后的下钻列表：我的收藏 / 热歌榜 / 网易云收藏 / 汽水喜欢 / 汽水最近播放 / 落雪榜单与主题歌单（仅在无搜索结果时显示）
  if (
    (nav === 'qq' || nav === 'lx' || nav === 'netease' || nav === 'qishui') &&
    detailList &&
    searchResults.length === 0 &&
    !searchErr
  ) {
    const isFav = detailList.kind === 'favorite'
    const isNeFav = detailList.kind === 'ne-favorite'
    const isQsLiked = detailList.kind === 'qs-liked'
    const isQsRecent = detailList.kind === 'qs-recent'
    const isLxDetail = detailList.kind === 'lx-board' || detailList.kind === 'lx-theme'
    // 下钻列表的 listId/list 用映射表，不再叠 6 层三元。
    const detailSource = {
      favorite: { listId: 'discover-fav', list: favTracks },
      hot: { listId: 'qq-hot', list: qqHotTracks },
      'ne-favorite': { listId: 'netease-fav', list: neFavTracks },
      'qs-liked': { listId: 'qishui-liked', list: qsLikedTracks },
      'qs-recent': { listId: 'qishui-recent', list: qsRecentTracks },
    }
    const source = isLxDetail
      ? { listId: detailList.listId, list: lxDetailTracks || detailList.tracks }
      : resolveDetailSource(detailList.kind, detailSource)
    const { listId: rawListId } = source
    const listId = rawListId || 'source-detail'
    // 空态要区分「没登录」与「已登录但接口失败」。只按 ok=false 判断，
    // 已登录用户遇到网络失败时会被错误地提示去扫码。
    const needsLogin =
      (isFav && !statuses.qq?.loggedIn) ||
      (isNeFav && !statuses.netease?.loggedIn) ||
      (isQsLiked && !statuses.qishui?.loggedIn) ||
      (isQsRecent && !statuses.qishui?.loggedIn)
    const detailState = isFav
      ? discover.favorite
      : isNeFav
        ? discover.neteaseFavorite
        : isQsLiked
          ? discover.qishuiLiked
          : isQsRecent
            ? discover.qishuiRecent
            : null
    const accountStateDetail = isFav || isNeFav || isQsLiked || isQsRecent
    // null 表示还没回来（骨架），只有明确 ok:false 才是失败。
    const detailPending = !needsLogin && accountStateDetail && detailState == null
    const loadFailed = !needsLogin && detailState?.ok === false
    // 登出后不能再拿旧列表继续渲染；登录态失效优先于缓存内容。
    const list = visibleDetailList(source, needsLogin)
    return (
      <>
        <ContentHead title={detailList.title || ''} sub={detailList.sub || ''}>
          <button type="button" className="soft-btn" onClick={() => changeDetail(null)}>
            <Icon name="chevronLeft" size={14} />
            返回
          </button>
        </ContentHead>
        {list.length === 0 ? (
          <Empty
            icon={detailPending ? '↻' : '♪'}
            text={detailPending ? '正在加载…' : '暂无歌曲'}
            hint={
              needsLogin
                ? '扫码登录后可查看'
                : detailPending
                  ? '歌单马上就好'
                  : loadFailed
                    ? '数据加载失败，请稍后重试'
                    : isQsLiked
                      ? '你还没有喜欢的歌曲，去汽水音乐点红心吧~'
                      : isQsRecent
                        ? '还没有播放记录，先听几首歌吧~'
                        : '数据加载失败，请稍后重试'
            }
            // 未登录导致的空态给一键登录入口
            action={
              needsLogin ? (
                <button
                  type="button"
                  className="soft-btn"
                  onClick={() => startLogin(isFav ? 'qq' : isNeFav ? 'netease' : 'qishui')}
                >
                  立即扫码登录
                </button>
              ) : null
            }
          />
        ) : (
          <div className="track-list" role="list" aria-label="歌曲列表">
            {list.map((track, i) => (
              <TrackRow
                key={trackUid(track, i)}
                track={track}
                index={i}
                active={!!current && baseKey(current.key) === baseKey(track.key)}
                isPlaying={isPlaying}
                onPlay={onTrackPlay}
                listId={listId}
                onContextMenu={onTrackContext}
                onDoubleClick={onTrackDouble}
                drag
                onDragStart={onDragStartStable}
                onDragEnd={onDragEndStable}
              />
            ))}
          </div>
        )}
      </>
    )
  }

  return (
    <>
      <ContentHead
        title={/** @type {Record<string, string>} */ (SOURCE_NAME)[nav]}
        sub={
          nav === 'qq'
            ? '歌单 · 榜单 · 猜你想听'
            : nav === 'netease'
              ? '收藏 · 心动 · 漫游 · 雷达'
              : nav === 'qishui'
                ? '我喜欢 · 最近播放 · 推荐流 · 场景电台'
                : '无需登录 · 聚合全网 · 支持歌词'
        }
      />
      {nav === 'lx' && (
        <div className="filter-row">
          <span>平台</span>
          <SegLiquid
            value={lxPlatform || ''}
            onChange={(v) => {
              setLxPlatform(v)
              /* 首页原地切平台不该借道「关闭详情」的整页转场：那会把 0.08s 淡出 + 0.18s 上移淡入
                 套在一次纯粹的数据过滤上，看起来像整页被翻了一遍。只有确实停在详情页时才关。 */
              if (detailList) changeDetail(null)
              /*
               * 判据是「这一刻是否真的在跑/展示搜索」，不是搜索框里有没有残留词：
               * 顶部搜索框提交过的词会一直留在 keyword 里，按它判断会把榜单里的普通切平台
               * 误当成「搜索结果里换平台」，平白再搜一轮、整页跳成搜索列表。
               * 但只看结果条数也不够：第一页在途时结果刚被清空，切平台会落进 else，
               * 只清展示态而不让令牌失效，旧平台的结果回来照样能填进新平台的列表。
               */
              const kw = keyword.trim()
              if (kw && (searching || searchResults.length > 0)) {
                // 搜索结果里切平台：按新平台重搜（doSearch 会先让上一轮在途请求失效）
                doSearch(kw, 'lx', v)
              } else {
                // 榜单/详情里切平台：只过滤榜单，顺手把上一次搜索的残留连在途请求一起作废
                resetSearch()
              }
            }}
            items={LX_PLATFORMS}
          />
        </div>
      )}
      {searchErr && <div className="tip-box error">{searchErr}</div>}
      {searchResults.length === 0 && !searchErr ? (
        searching ? (
          <Empty icon="⌕" text="搜索中…" hint="请稍候" />
        ) : nav === 'qq' ? (
          <QqDiscoverSection
            statuses={statuses}
            discover={discover}
            favTracks={favTracks}
            qqHotTracks={qqHotTracks}
            radioTracks={radioTracks}
            recTracks={recTracks}
            qqPending={qqPending}
            current={current}
            isPlaying={isPlaying}
            feedPending={feedPending}
            totalOf={totalOf}
            changeDetail={changeDetail}
            onTrackPlay={onTrackPlay}
            nextTrack={nextTrack}
            prevTrack={prevTrack}
            togglePlay={togglePlay}
          />
        ) : nav === 'netease' ? (
          <NeteaseDiscoverSection
            statuses={statuses}
            discover={discover}
            neFavTracks={neFavTracks}
            neHeartTracks={neHeartTracks}
            neRoamTracks={neRoamTracks}
            neRadarTracks={neRadarTracks}
            nePending={nePending}
            current={current}
            isPlaying={isPlaying}
            feedPending={feedPending}
            totalOf={totalOf}
            changeDetail={changeDetail}
            onTrackPlay={onTrackPlay}
            nextTrack={nextTrack}
            prevTrack={prevTrack}
            togglePlay={togglePlay}
          />
        ) : nav === 'qishui' ? (
          <QishuiDiscoverSection
            statuses={statuses}
            discover={discover}
            qsLikedTracks={qsLikedTracks}
            qsRecentTracks={qsRecentTracks}
            qsFeedTracks={qsFeedTracks}
            qsSceneTracks={qsSceneTracks}
            qsPending={qsPending}
            current={current}
            isPlaying={isPlaying}
            feedPending={feedPending}
            totalOf={totalOf}
            qishuiLikedSub={qishuiLikedSub}
            changeDetail={changeDetail}
            onTrackPlay={onTrackPlay}
            nextTrack={nextTrack}
            prevTrack={prevTrack}
            togglePlay={togglePlay}
            onDislike={handleQishuiDislike}
          />
        ) : (
          <LxHomeSection
            shownBoards={shownBoards}
            lxBoardCards={lxBoardCards}
            lxToplists={lxToplists}
            lxUpdatedAt={lxUpdatedAt}
            lxRefreshing={lxRefreshing}
            refreshLx={refreshLx}
            lxPlatform={lxPlatform}
            lxThemes={lxThemes}
            lxThemesLoading={lxThemesLoading}
            loadLxThemes={loadLxThemes}
            shownThemes={shownThemes}
            lxThemeCards={lxThemeCards}
            lxHot={lxHot}
            hotTracks={hotTracks}
            lxHotLoading={lxHotLoading}
            loadLxHot={loadLxHot}
            current={current}
            isPlaying={isPlaying}
            onTrackPlay={onTrackPlay}
            onTrackContext={onTrackContext}
            onTrackDouble={onTrackDouble}
            onDragStartStable={onDragStartStable}
            onDragEndStable={onDragEndStable}
          />
        )
      ) : (
        <div className="track-list" role="list" aria-label="歌曲列表">
          {searchTracks.map((track, i) => (
            <TrackRow
              key={trackUid(track, i)}
              track={track}
              index={i}
              active={!!current && baseKey(current.key) === baseKey(track.key)}
              isPlaying={isPlaying}
              onPlay={onTrackPlay}
              listId={nav}
              onContextMenu={onTrackContext}
              onDoubleClick={onTrackDouble}
              drag
              onDragStart={onDragStartStable}
              onDragEnd={onDragEndStable}
            />
          ))}
        </div>
      )}
    </>
  )
}
