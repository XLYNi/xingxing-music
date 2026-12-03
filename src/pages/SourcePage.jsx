import { ContentHead, Empty, EntryCard } from '../components/EntryCard.jsx'
import {
  HEARTBEAT_SCENES,
  QISHUI_FEED_SCENES,
  QISHUI_SCENE_SCENES,
  RADAR_NETEASE_SCENES,
  RADIO_SCENES,
  RECOMMEND_SCENES,
  ROAMING_SCENES,
} from '../lib/scenes.js'
import Icon from '../ui/Icon.jsx'
import { LX_BOARD_BADGE, LX_PLATFORMS, SOURCE_NAME, baseKey, trackUid } from '../lib/trackUtils.js'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import ScenarioCard from '../components/ScenarioCard.jsx'
import SegLiquid from '../ui/SegLiquid.jsx'
import TrackRow from '../components/TrackRow.jsx'
import useSourceLists from '../hooks/useSourceLists.js'
import { resolveDetailSource, visibleDetailList } from '../lib/sourceDetail.js'
import { ElectronAPI } from '../lib/trackUtils.js'
import { useCallback, useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import {
  usePlayerState,
  usePlayerActions,
  useLibrary,
  useSearch,
  useExplore,
  useNavigation,
  useAccount,
  useAppActions,
} from '../ui/AppContexts.jsx'
/** @typedef {import('../types/models').DetailList} DetailList */
/** @typedef {import('../types/models').Track} Track */
// total 缺失/非数字时统一显示占位，不能拼出“共 undefined 首”。
/** @param {{ total?: unknown } | null | undefined} v */
const totalOf = (v) => {
  const total = Number(v?.total)
  return Number.isFinite(total) ? total : '—'
}
// 汽水车机 /playlist/detail/ 对红心歌单只回可播曲目，但歌单元数据仍有 track_cnt。
// 有 expected 且大于实际列表时明确显示“当前可播 N 首”，不把截断后的 4 首当成全部。
/** @param {{ total?: unknown, expected?: unknown } | null | undefined} v */
const qishuiLikedSub = (v) => {
  const total = Number(v?.total)
  const expected = Number(v?.expected)
  return Number.isFinite(expected) && Number.isFinite(total) && expected > total
    ? `共 ${expected} 首 · 当前可播 ${total} 首`
    : `共 ${totalOf(v)} 首 · 汽水红心歌单`
}

// 音源首页（落雪用 .lx-home，其它平台用 .discover-area）才是真正滚动的那层
// 进入歌单详情后它会被卸载，所以返回时必须把 scrollTop 还给新建的同名节点。
function sourceHomeScroller() {
  const content = document.querySelector('.content')
  return content?.querySelector('.lx-home') || content?.querySelector('.discover-area') || null
}
export default function SourcePage() {
  const { current, isPlaying } = usePlayerState()
  const {
    contextListsRef,
    nextTrack,
    onTrackContext,
    onTrackDouble,
    onTrackPlay,
    playAll,
    prevTrack,
    shuffleAll,
    togglePlay,
    onDragStartStable,
    onDragEndStable,
  } = usePlayerActions()
  const { detailList, setDetailList } = useLibrary()
  const {
    doSearch,
    keyword,
    searchErr,
    searchResults,
    searching,
    setSearchErr,
    setSearchResults,
    setSearching,
  } = useSearch()
  const {
    discover,
    loadLxHot,
    loadLxThemes,
    lxHot,
    lxHotLoading,
    lxPlatform,
    lxThemes,
    lxThemesLoading,
    lxToplists,
    setLxPlatform,
  } = useExplore()
  const { nav } = useNavigation()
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
          <PlayAllButtons tracks={list} onPlayAll={playAll} onShuffleAll={shuffleAll} />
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
          <div className="track-list">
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
              // 平台切换等同关闭详情：走统一入口，保留滚动恢复与转场。
              changeDetail(null)
              const kw = keyword.trim()
              if (kw) {
                // 有搜索词：按新平台重搜
                doSearch(kw, 'lx', v)
              } else {
                // 无搜索词：平台栏用于区分榜单——清空歌曲列表，让榜单卡片区按所选平台过滤显示
                setSearchResults([])
                setSearchErr('')
                setSearching(false)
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
          <div className="discover-area">
            <EntryCard
              icon="♥"
              tone="fav"
              title="我的收藏"
              pending={feedPending('qq', 'favorite')}
              sub={
                discover.favorite?.ok
                  ? `共 ${totalOf(discover.favorite)} 首 · ${discover.favorite.name}`
                  : statuses.qq.loggedIn
                    ? '加载失败，点开重试'
                    : '扫码登录后可查看'
              }
              cover={favTracks[0]?.image}
              onOpen={() =>
                changeDetail({
                  kind: 'favorite',
                  title: '我的收藏',
                  sub: discover.favorite?.ok
                    ? `共 ${totalOf(discover.favorite)} 首 · ${discover.favorite.name}`
                    : '你的 QQ 音乐私人歌单',
                })
              }
            />
            <EntryCard
              icon="♫"
              tone="hot"
              title="热歌榜"
              sub={
                discover.hot?.ok ? `${discover.hot.name} · ${totalOf(discover.hot)} 首` : 'QQ 音乐官方热歌榜'
              }
              cover={qqHotTracks[0]?.image}
              onOpen={() =>
                changeDetail({
                  kind: 'hot',
                  title: '热歌榜',
                  sub: discover.hot?.ok
                    ? `${discover.hot.name} · 共 ${totalOf(discover.hot)} 首`
                    : 'QQ 音乐官方热歌榜',
                })
              }
            />
            {/* 卡1：猜你喜欢 → 官方电台 get_radio_track(id=99)；卡2：雷达推荐 → 官方 GetRadarSong */}
            <ScenarioCard
              tracks={radioTracks}
              onPlay={onTrackPlay}
              onNext={nextTrack}
              onPrev={prevTrack}
              onResume={togglePlay}
              current={current}
              isPlaying={isPlaying}
              listId="discover-radio"
              label="猜你喜欢 · 官方电台"
              scenes={RADIO_SCENES}
              idleText="待播放 · 点▶开始猜你喜欢"
              loading={qqPending || discover.radio == null}
            />
            <ScenarioCard
              tracks={recTracks}
              onPlay={onTrackPlay}
              onNext={nextTrack}
              onPrev={prevTrack}
              onResume={togglePlay}
              current={current}
              isPlaying={isPlaying}
              listId="discover-rec"
              label="雷达推荐 · 官方雷达"
              scenes={RECOMMEND_SCENES}
              idleText="待播放 · 点▶开始雷达推荐"
              loading={qqPending || discover.recommend == null}
            />
          </div>
        ) : nav === 'netease' ? (
          <div className="discover-area">
            <EntryCard
              icon="♥"
              tone="fav"
              title="我的收藏"
              pending={feedPending('netease', 'neteaseFavorite')}
              sub={
                !statuses.netease.loggedIn
                  ? '扫码登录后可查看'
                  : discover.neteaseFavorite?.ok
                    ? `共 ${totalOf(discover.neteaseFavorite)} 首 · ${discover.neteaseFavorite.name}`
                    : '我喜欢的音乐'
              }
              cover={neFavTracks[0]?.image}
              onOpen={() =>
                changeDetail({
                  kind: 'ne-favorite',
                  title: '我的收藏',
                  sub: discover.neteaseFavorite?.ok
                    ? `共 ${totalOf(discover.neteaseFavorite)} 首 · ${discover.neteaseFavorite.name}`
                    : '网易云「我喜欢的音乐」',
                })
              }
            />
            {/* 三张场景卡：心动模式 / 私人漫游 / 私人雷达，均走网易云官方接口；未登录时与 QQ 页一样显示锁定空卡 */}
            <ScenarioCard
              tracks={neHeartTracks}
              onPlay={onTrackPlay}
              onNext={nextTrack}
              onPrev={prevTrack}
              onResume={togglePlay}
              current={current}
              isPlaying={isPlaying}
              listId="netease-heartbeat"
              label="心动模式 · 官方推荐"
              scenes={HEARTBEAT_SCENES}
              idleText="待播放 · 点▶开启心动模式"
              loading={nePending || (statuses.netease.loggedIn && discover.neteaseHeartbeat == null)}
            />
            <ScenarioCard
              tracks={neRoamTracks}
              onPlay={onTrackPlay}
              onNext={nextTrack}
              onPrev={prevTrack}
              onResume={togglePlay}
              current={current}
              isPlaying={isPlaying}
              listId="netease-roaming"
              label="私人漫游 · 私人 FM"
              scenes={ROAMING_SCENES}
              idleText="待播放 · 点▶开始私人漫游"
              loading={nePending || (statuses.netease.loggedIn && discover.neteaseRoaming == null)}
            />
            <ScenarioCard
              tracks={neRadarTracks}
              onPlay={onTrackPlay}
              onNext={nextTrack}
              onPrev={prevTrack}
              onResume={togglePlay}
              current={current}
              isPlaying={isPlaying}
              listId="netease-radar"
              label="私人雷达 · 每日推荐"
              scenes={RADAR_NETEASE_SCENES}
              idleText="待播放 · 点▶开启私人雷达"
              loading={nePending || (statuses.netease.loggedIn && discover.neteaseRadar == null)}
            />
          </div>
        ) : nav === 'qishui' ? (
          <div className="discover-area">
            <EntryCard
              icon="♥"
              tone="fav"
              title="我的喜欢"
              pending={feedPending('qishui', 'qishuiLiked')}
              sub={
                !statuses.qishui.loggedIn
                  ? '扫码登录后可查看'
                  : discover.qishuiLiked?.ok
                    ? qishuiLikedSub(discover.qishuiLiked)
                    : '登录后查看汽水红心歌曲'
              }
              cover={qsLikedTracks[0]?.image}
              onOpen={() =>
                changeDetail({
                  kind: 'qs-liked',
                  title: '我的喜欢',
                  sub: discover.qishuiLiked?.ok
                    ? qishuiLikedSub(discover.qishuiLiked)
                    : '汽水音乐「我喜欢的音乐」',
                })
              }
            />
            <EntryCard
              icon="◷"
              tone="hot"
              title="最近播放"
              pending={feedPending('qishui', 'qishuiRecent')}
              sub={
                !statuses.qishui.loggedIn
                  ? '扫码登录后可查看'
                  : discover.qishuiRecent?.ok
                    ? `最近 ${totalOf(discover.qishuiRecent)} 首 · 你的播放足迹`
                    : '登录后查看最近播放'
              }
              cover={qsRecentTracks[0]?.image}
              onOpen={() =>
                changeDetail({
                  kind: 'qs-recent',
                  title: '最近播放',
                  sub: discover.qishuiRecent?.ok
                    ? `最近 ${totalOf(discover.qishuiRecent)} 首 · 你的播放足迹`
                    : '汽水音乐最近播放',
                })
              }
            />
            {/* 两张场景卡：推荐流 / 场景电台；未登录时同样显示锁定空卡 */}
            <ScenarioCard
              tracks={qsFeedTracks}
              onPlay={onTrackPlay}
              onNext={nextTrack}
              onPrev={prevTrack}
              onResume={togglePlay}
              current={current}
              isPlaying={isPlaying}
              listId="qishui-feed"
              label="推荐流 · 汽水官方"
              scenes={QISHUI_FEED_SCENES}
              idleText="待播放 · 点▶开始推荐流"
              loading={qsPending || discover.qishuiFeed == null}
              onDislike={handleQishuiDislike}
            />
            <ScenarioCard
              tracks={qsSceneTracks}
              onPlay={onTrackPlay}
              onNext={nextTrack}
              onPrev={prevTrack}
              onResume={togglePlay}
              current={current}
              isPlaying={isPlaying}
              listId="qishui-scene"
              label={`场景电台 · ${discover.qishuiScene?.scene || '汽水官方'}`}
              scenes={QISHUI_SCENE_SCENES}
              idleText="待播放 · 点▶开始场景电台"
              loading={qsPending || discover.qishuiScene == null}
              onDislike={handleQishuiDislike}
            />
          </div>
        ) : (
          <div className="lx-home">
            {/* 真实平台榜单（网易/酷狗公开榜单）+ 主题歌单（搜索热度聚合，非官方榜单）。
                    官方榜单快照秒出；主题歌单/热度推荐进页默认加载，先骨架后渐进上屏。 */}
            <div className="lx-explore">
              {!!shownBoards.length && (
                <>
                  <div className="lx-group-title">
                    官方榜单 <span>各平台公开榜 · 曲目由落雪音源解析播放</span>
                  </div>
                  <div className="discover-area lx-card-grid">
                    {lxBoardCards.map(({ board, count, cover, open }) => (
                      <EntryCard
                        key={board.id}
                        icon="♬"
                        tone="hot"
                        title={board.name || ''}
                        sub={`${board.sub || ''} · ${count} 首`}
                        cover={cover}
                        badge={
                          /** @type {Record<string, { text: string, tone: string }>} */ (LX_BOARD_BADGE)[
                            board.platform || ''
                          ] || { text: '榜单', tone: 'badge-hot' }
                        }
                        onOpen={open}
                      />
                    ))}
                  </div>
                </>
              )}
              {lxToplists == null && !shownBoards.length && <div className="lx-hot-loading">榜单加载中…</div>}
              {lxToplists != null && !shownBoards.length && (
                <div className="lx-hot-loading">该平台暂无榜单，切到「全部」查看</div>
              )}
              {/* 主题歌单：仅"全部"页显示；进页自动加载，骨架占位，加载完可直接刷新 */}
              {!lxPlatform && (
                <>
                  <div className="lx-group-title">
                    主题歌单 <span>多平台搜索热度聚合 · 非官方榜单</span>
                    {lxThemes != null && !lxThemesLoading && (
                      <button
                        type="button"
                        className="lx-load-btn"
                        onClick={loadLxThemes}
                        title="重新加载主题歌单"
                      >
                        <Icon name="refresh" size={12} />
                        刷新
                      </button>
                    )}
                  </div>
                  {lxThemes == null ? (
                    <div className="discover-area lx-card-grid" aria-busy="true" aria-label="主题歌单加载中">
                      {[0, 1, 2, 3].map((i) => (
                        <EntryCard key={`lx-theme-sk-${i}`} icon="♪" title="主题歌单" pending />
                      ))}
                    </div>
                  ) : shownThemes.length > 0 ? (
                    <div className="discover-area lx-card-grid">
                      {lxThemeCards.map(({ theme, count, cover, open }) => (
                        <EntryCard
                          key={theme.id}
                          icon={theme.icon || ''}
                          tone={theme.tone || ''}
                          title={theme.title || ''}
                          sub={`${theme.sub || ''} · ${count} 首`}
                          cover={cover}
                          badge={{ text: '热度', tone: 'badge-hot' }}
                          onOpen={open}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="lx-hot-loading">暂无主题歌单，可点「刷新」重试</div>
                  )}
                </>
              )}
            </div>
            <div className="lx-hot">
              <div className="lx-hot-title">
                热度推荐{' '}
                <span>
                  {lxPlatform
                    ? (LX_PLATFORMS.find(([v]) => v === lxPlatform)?.[1] || lxPlatform) + ' · '
                    : '落雪聚合 · 多平台'}
                  搜索排名加权（非官方榜单）
                </span>
              </div>
              {lxHot == null ? (
                <div className="lx-load-slot" aria-busy="true">
                  <span>正在加载热度推荐…（多平台搜索排名聚合）</span>
                </div>
              ) : hotTracks.length === 0 ? (
                <Empty
                  icon="♪"
                  text="暂无热门推荐"
                  hint="可重新加载，或在顶部搜索"
                  action={
                    <button type="button" className="soft-btn" onClick={loadLxHot} disabled={lxHotLoading}>
                      <Icon name="refresh" size={14} />
                      {lxHotLoading ? '加载中…' : '重新加载'}
                    </button>
                  }
                />
              ) : (
                <div className="track-list">
                  {hotTracks.map((track, i) => (
                    <TrackRow
                      key={trackUid(track, i)}
                      track={track}
                      index={i}
                      active={!!current && baseKey(current.key) === baseKey(track.key)}
                      isPlaying={isPlaying}
                      onPlay={onTrackPlay}
                      listId="lxhot"
                      onContextMenu={onTrackContext}
                      onDoubleClick={onTrackDouble}
                      drag
                      onDragStart={onDragStartStable}
                      onDragEnd={onDragEndStable}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )
      ) : (
        <div className="track-list">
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
