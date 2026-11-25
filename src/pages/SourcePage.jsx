// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）
// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量
import { ContentHead, Empty, EntryCard } from '../components/EntryCard.jsx'
import { HEARTBEAT_SCENES, QISHUI_FEED_SCENES, QISHUI_SCENE_SCENES, RADAR_NETEASE_SCENES, RADIO_SCENES, RECOMMEND_SCENES, ROAMING_SCENES } from '../lib/scenes.js'
import Icon from '../ui/Icon.jsx'
import { LX_BOARD_BADGE, LX_PLATFORMS, SOURCE_NAME, withListKey } from '../lib/trackUtils.js'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import ScenarioCard from '../components/ScenarioCard.jsx'
import SegLiquid from '../ui/SegLiquid.jsx'
import TrackRow from '../components/TrackRow.jsx'
import { toOnlineTrack } from '../lib/trackParse.js'
import { useEffect, useMemo } from 'react'
export default function SourcePage(p) {
  const { homeOnly, AccountCard, contextListsRef, current, detailList, discover, doSearch, isPlaying, keyword, loadLxHot, loadLxThemes, lxHot, lxHotLoading, lxPlatform, lxThemes, lxThemesLoading, lxToplists, nav, nextTrack, onTrackContext, onTrackDouble, onTrackPlay, playAll, prevTrack, searchErr, searchResults, searching, setDetailList, setLxPlatform, setSearchErr, setSearchResults, setSearching, shuffleAll, startLogin, statuses, togglePlay, onDragStartStable, onDragEndStable } = p
  // 派生列表统一进 useMemo：原先这些数组每次渲染都是新引用，会把下面的登记 effect
  // 每个 commit 都跑一遍，并把整份列表再 map/toOnlineTrack 一遍。数据不变时不再重算。
  const {
    searchTracks, hotTracks, shownBoards, shownThemes,
    favTracks, qqHotTracks, recTracks, radioTracks,
    neFavTracks, neHeartTracks, neRoamTracks, neRadarTracks,
    qsLikedTracks, qsRecentTracks, qsFeedTracks, qsSceneTracks,
  } = useMemo(() => {
    // 平台栏区分热度推荐：选具体平台只显示该平台来源的推荐曲目；"全部"显示全部
    const hotTracks = (lxHot || [])
      .filter((item) => !lxPlatform || item.platform === lxPlatform)
      .map((item) => toOnlineTrack(item, 'lx'))
    // 平台栏区分榜单：选具体平台只显示该平台的官方榜；主题歌单跨平台，仅"全部"时显示
    const shownBoards = (lxToplists || []).filter((b) => !lxPlatform || b.platform === lxPlatform)
    const shownThemes = lxPlatform ? [] : (lxThemes || [])
    // QQ 发现页三个板块的曲目，登记供卡片点歌 / 下钻列表播放使用
    const favTracks = discover.favorite?.ok ? discover.favorite.list.map((item) => toOnlineTrack(item, 'qq')) : []
    const qqHotTracks = discover.hot?.ok ? discover.hot.list.map((item) => toOnlineTrack(item, 'qq')) : []
    const recTracks = discover.recommend?.ok ? discover.recommend.list.map((item) => toOnlineTrack(item, 'qq')) : []
    const radioTracks = discover.radio?.ok ? discover.radio.list.map((item) => toOnlineTrack(item, 'qq')) : []
    // 网易云发现页四块曲目（收藏走列表，其余三张走洗牌袋）
    const neFavTracks = withListKey(discover.neteaseFavorite?.ok ? discover.neteaseFavorite.list.map((item) => toOnlineTrack(item, 'netease')) : [], 'netease-fav')
    const neHeartTracks = withListKey(discover.neteaseHeartbeat?.ok ? discover.neteaseHeartbeat.list.map((item) => toOnlineTrack(item, 'netease')) : [], 'netease-heartbeat')
    const neRoamTracks = withListKey(discover.neteaseRoaming?.ok ? discover.neteaseRoaming.list.map((item) => toOnlineTrack(item, 'netease')) : [], 'netease-roaming')
    const neRadarTracks = withListKey(discover.neteaseRadar?.ok ? discover.neteaseRadar.list.map((item) => toOnlineTrack(item, 'netease')) : [], 'netease-radar')
    // 汽水发现页四块曲目（喜欢/最近播放走列表，推荐流/场景电台走洗牌袋）
    const qsLikedTracks = withListKey(discover.qishuiLiked?.ok ? discover.qishuiLiked.list.map((item) => toOnlineTrack(item, 'qishui')) : [], 'qishui-liked')
    const qsRecentTracks = withListKey(discover.qishuiRecent?.ok ? discover.qishuiRecent.list.map((item) => toOnlineTrack(item, 'qishui')) : [], 'qishui-recent')
    const qsFeedTracks = withListKey(discover.qishuiFeed?.ok ? discover.qishuiFeed.list.map((item) => toOnlineTrack(item, 'qishui')) : [], 'qishui-feed')
    const qsSceneTracks = withListKey(discover.qishuiScene?.ok ? discover.qishuiScene.list.map((item) => toOnlineTrack(item, 'qishui')) : [], 'qishui-scene')
    return {
      searchTracks: searchResults.map((item) => toOnlineTrack(item, nav)),
      hotTracks, shownBoards, shownThemes,
      favTracks, qqHotTracks, recTracks, radioTracks,
      neFavTracks, neHeartTracks, neRoamTracks, neRadarTracks,
      qsLikedTracks, qsRecentTracks, qsFeedTracks, qsSceneTracks,
    }
  }, [searchResults, nav, lxHot, lxPlatform, lxToplists, lxThemes, discover])
  /* 榜单/主题卡片的 onOpen 必须引用稳定：
     EntryCard 是 memo，onOpen 每次都新建的话 memo 立刻失效，29 张卡片的 props
     全部变化 —— 切页、还有常驻实例的每次 App 渲染都要把 29 张卡重排一遍。
     这里连同 tracks/cover 一起预先算好，只在数据本身变化时重建。 */
  const lxBoardCards = useMemo(() => shownBoards.map((board) => {
    const tracks = withListKey((board.tracks || []).map((t) => toOnlineTrack(t, 'lx')), 'lx-board-' + board.id)
    return {
      board,
      tracks,
      cover: tracks[0]?.image,
      open: () => setDetailList({ kind: 'lx-board', title: board.name, sub: `${board.sub} · 共 ${tracks.length} 首`, listId: 'lx-board-' + board.id, tracks }),
    }
  }), [shownBoards, setDetailList])
  const lxThemeCards = useMemo(() => shownThemes.map((theme) => {
    const tracks = withListKey((theme.tracks || []).map((t) => toOnlineTrack(t, 'lx')), 'lx-theme-' + theme.id)
    return {
      theme,
      tracks,
      cover: tracks[0]?.image,
      open: () => setDetailList({ kind: 'lx-theme', title: theme.title, sub: `${theme.sub} · 共 ${tracks.length} 首`, listId: 'lx-theme-' + theme.id, tracks }),
    }
  }), [shownThemes, setDetailList])
      // 登记播放上下文列表：原先在渲染期直接写 contextListsRef，属于 render 副作用。
      // 挪到 effect（commit 之后）执行；读取方都是点击类事件，时序不变。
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
        // 落雪榜单/主题歌单的曲目只存在于 detailList，一并登记（原先写在下方分支里）
        if (detailList && (detailList.kind === 'lx-board' || detailList.kind === 'lx-theme') && detailList.listId) {
          ref[detailList.listId] = detailList.tracks
        }
      }, [nav, searchTracks, hotTracks, favTracks, qqHotTracks, recTracks, radioTracks,
        neFavTracks, neHeartTracks, neRoamTracks, neRadarTracks,
        qsLikedTracks, qsRecentTracks, qsFeedTracks, qsSceneTracks, contextListsRef, detailList])
      // 注：上面这些数组每次渲染都是新引用，effect 实际每个 commit 跑一次——与原先"每帧登记"等价。

      // 卡片点开后的下钻列表：我的收藏 / 热歌榜 / 网易云收藏 / 汽水喜欢 / 汽水最近播放 / 落雪榜单与主题歌单（仅在无搜索结果时显示）
      // homeOnly 的实例是常驻的落雪页（切页时不销毁），它只显示自己的首页 ——
      // 否则用户在 QQ/汽水页点开下钻时，这个隐藏实例也会跟着渲一份一模一样的列表。
      if (!homeOnly && (nav === 'qq' || nav === 'lx' || nav === 'netease' || nav === 'qishui') && detailList && searchResults.length === 0 && !searchErr) {
        const isFav = detailList.kind === 'favorite'
        const isNeFav = detailList.kind === 'ne-favorite'
        const isQsLiked = detailList.kind === 'qs-liked'
        const isQsRecent = detailList.kind === 'qs-recent'
        const isLxDetail = detailList.kind === 'lx-board' || detailList.kind === 'lx-theme'
        const listId = isLxDetail ? detailList.listId : isNeFav ? 'netease-fav' : isFav ? 'discover-fav' : isQsLiked ? 'qishui-liked' : isQsRecent ? 'qishui-recent' : 'qq-hot'
        const list = isLxDetail ? detailList.tracks : isNeFav ? neFavTracks : isFav ? favTracks : isQsLiked ? qsLikedTracks : isQsRecent ? qsRecentTracks : qqHotTracks
        return (
          <>
            <ContentHead title={detailList.title} sub={detailList.sub}>
              <button className="soft-btn" onClick={() => setDetailList(null)}><Icon name="chevronLeft" size={14} />返回</button>
              <PlayAllButtons tracks={list} onPlayAll={playAll} onShuffleAll={shuffleAll} />
            </ContentHead>
            {list.length === 0
              ? <Empty icon="♪" text="暂无歌曲"
                  hint={(isFav && !discover.favorite?.ok) || (isNeFav && !discover.neteaseFavorite?.ok) || (isQsLiked && !discover.qishuiLiked?.ok) || (isQsRecent && !discover.qishuiRecent?.ok)
                    ? '扫码登录后可查看'
                    : isQsLiked ? '你还没有喜欢的歌曲，去汽水音乐点红心吧~'
                    : isQsRecent ? '还没有播放记录，先听几首歌吧~'
                    : '数据加载失败，请稍后重试'}
                  // U8：未登录导致的空态给一键登录入口
                  action={((isFav && !discover.favorite?.ok) || (isNeFav && !discover.neteaseFavorite?.ok) || (isQsLiked && !discover.qishuiLiked?.ok) || (isQsRecent && !discover.qishuiRecent?.ok))
                    ? <button className="soft-btn" onClick={() => startLogin(isFav ? 'qq' : isNeFav ? 'netease' : 'qishui')}>立即扫码登录</button>
                    : null} />
              : <div className="track-list">{list.map((track, i) =>
                  <TrackRow key={track.key + i} track={track} index={i} active={current?.key === track.key} isPlaying={isPlaying} onPlay={onTrackPlay} listId={listId}  onContextMenu={onTrackContext} onDoubleClick={onTrackDouble} drag onDragStart={onDragStartStable} onDragEnd={onDragEndStable} />
                )}</div>}
          </>
        )
      }

      return (
        <>
          <ContentHead title={SOURCE_NAME[nav]} sub={nav === 'qq' ? '歌单 · 榜单 · 猜你想听' : nav === 'netease' ? '登录后可查看收藏 · 心动 · 漫游 · 雷达' : nav === 'qishui' ? '我喜欢 · 最近播放 · 推荐流 · 场景电台' : '无需登录 · 聚合全网 · 支持歌词'} />
          {nav === 'lx' && (
            <div className="filter-row">
              <span>平台</span>
              <SegLiquid
                value={lxPlatform}
                onChange={(v) => {
                  setLxPlatform(v)
                  setDetailList(null)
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
          {searchResults.length === 0 && !searchErr
            ? searching
              ? <Empty icon="⌕" text="搜索中…" hint="请稍候" />
              : nav === 'qq'
                ? <div className="discover-area">
                    <EntryCard
                      icon="♥" tone="fav" title="我的收藏"
                      sub={discover.favorite?.ok ? `共 ${discover.favorite.total} 首 · ${discover.favorite.name}` : '扫码登录后可查看'}
                      cover={favTracks[0]?.image}
                      onOpen={() => setDetailList({ kind: 'favorite', title: '我的收藏', sub: discover.favorite?.ok ? `共 ${discover.favorite.total} 首 · ${discover.favorite.name}` : '你的 QQ 音乐私人歌单' })}
                    />
                    <EntryCard
                      icon="♫" tone="hot" title="热歌榜"
                      sub={discover.hot?.ok ? `${discover.hot.name} · ${discover.hot.total} 首` : 'QQ 音乐官方热歌榜'}
                      cover={qqHotTracks[0]?.image}
                      onOpen={() => setDetailList({ kind: 'hot', title: '热歌榜', sub: discover.hot?.ok ? `${discover.hot.name} · 共 ${discover.hot.total} 首` : 'QQ 音乐官方热歌榜' })}
                    />
                    {/* 卡1：猜你喜欢 → 官方电台 get_radio_track(id=99)；卡2：雷达推荐 → 官方 GetRadarSong */}
                    <ScenarioCard tracks={radioTracks} onPlay={onTrackPlay} onNext={nextTrack} onPrev={prevTrack} onResume={togglePlay} current={current} isPlaying={isPlaying} listId="discover-radio" label="猜你喜欢 · 官方电台" badge="荐" tone="radio" scenes={RADIO_SCENES} idleText="待播放 · 点▶开始猜你喜欢" loading={discover.radio == null} />
                    <ScenarioCard tracks={recTracks} onPlay={onTrackPlay} onNext={nextTrack} onPrev={prevTrack} onResume={togglePlay} current={current} isPlaying={isPlaying} listId="discover-rec" label="雷达推荐 · 官方雷达" badge="雷" scenes={RECOMMEND_SCENES} idleText="待播放 · 点▶开始雷达推荐" loading={discover.recommend == null} />
                  </div>
                : nav === 'netease'
                ? (statuses.netease.loggedIn
                  ? <div className="discover-area">
                      <EntryCard
                        icon="♥" tone="fav" title="我的收藏"
                        sub={discover.neteaseFavorite?.ok ? `共 ${discover.neteaseFavorite.total} 首 · ${discover.neteaseFavorite.name}` : '我喜欢的音乐'}
                        cover={neFavTracks[0]?.image}
                        onOpen={() => setDetailList({ kind: 'ne-favorite', title: '我的收藏', sub: discover.neteaseFavorite?.ok ? `共 ${discover.neteaseFavorite.total} 首 · ${discover.neteaseFavorite.name}` : '网易云「我喜欢的音乐」' })}
                      />
                      {/* 三张场景卡：心动模式 / 私人漫游 / 私人雷达，均走网易云官方接口 */}
                      <ScenarioCard tracks={neHeartTracks} onPlay={onTrackPlay} onNext={nextTrack} onPrev={prevTrack} onResume={togglePlay} current={current} isPlaying={isPlaying} listId="netease-heartbeat" label="心动模式 · 官方推荐" badge="心" tone="heart" scenes={HEARTBEAT_SCENES} idleText="待播放 · 点▶开启心动模式" loading={discover.neteaseHeartbeat == null} />
                      <ScenarioCard tracks={neRoamTracks} onPlay={onTrackPlay} onNext={nextTrack} onPrev={prevTrack} onResume={togglePlay} current={current} isPlaying={isPlaying} listId="netease-roaming" label="私人漫游 · 私人 FM" badge="漫" tone="roam" scenes={ROAMING_SCENES} idleText="待播放 · 点▶开始私人漫游" loading={discover.neteaseRoaming == null} />
                      <ScenarioCard tracks={neRadarTracks} onPlay={onTrackPlay} onNext={nextTrack} onPrev={prevTrack} onResume={togglePlay} current={current} isPlaying={isPlaying} listId="netease-radar" label="私人雷达 · 每日推荐" badge="雷" tone="radar" scenes={RADAR_NETEASE_SCENES} idleText="待播放 · 点▶开启私人雷达" loading={discover.neteaseRadar == null} />
                    </div>
                  : <div className="note-box">
                      网易云官方音源已接入（搜索 / 播放 / 歌词 / 收藏 / 心动模式 / 私人漫游 / 私人雷达）。
                      这些个性化内容需要登录后才可查看——请在下方扫码登录网易云音乐。顶部搜索框搜索到的「网易云」歌曲无需登录也能播放。
                      <div className="account-list"><AccountCard p="netease" /></div>
                    </div>)
                : nav === 'qishui'
                ? (statuses.qishui.loggedIn
                  ? <div className="discover-area">
                      <EntryCard
                        icon="♥" tone="fav" title="我的喜欢"
                        sub={discover.qishuiLiked?.ok ? `共 ${discover.qishuiLiked.total} 首 · 汽水红心歌单` : '登录后查看汽水红心歌曲'}
                        cover={qsLikedTracks[0]?.image}
                        onOpen={() => setDetailList({ kind: 'qs-liked', title: '我的喜欢', sub: discover.qishuiLiked?.ok ? `共 ${discover.qishuiLiked.total} 首 · 汽水红心歌单` : '汽水音乐「我喜欢的音乐」' })}
                      />
                      <EntryCard
                        icon="◷" tone="hot" title="最近播放"
                        sub={discover.qishuiRecent?.ok ? `最近 ${discover.qishuiRecent.total} 首 · 你的播放足迹` : '登录后查看最近播放'}
                        cover={qsRecentTracks[0]?.image}
                        onOpen={() => setDetailList({ kind: 'qs-recent', title: '最近播放', sub: discover.qishuiRecent?.ok ? `最近 ${discover.qishuiRecent.total} 首 · 你的播放足迹` : '汽水音乐最近播放' })}
                      />
                      {/* 两张场景卡：推荐流 / 场景电台，均走汽水官方车机接口 */}
                      <ScenarioCard tracks={qsFeedTracks} onPlay={onTrackPlay} onNext={nextTrack} onPrev={prevTrack} onResume={togglePlay} current={current} isPlaying={isPlaying} listId="qishui-feed" label="推荐流 · 汽水官方" badge="荐" tone="qishui" scenes={QISHUI_FEED_SCENES} idleText="待播放 · 点▶开始推荐流" loading={discover.qishuiFeed == null} />
                      <ScenarioCard tracks={qsSceneTracks} onPlay={onTrackPlay} onNext={nextTrack} onPrev={prevTrack} onResume={togglePlay} current={current} isPlaying={isPlaying} listId="qishui-scene" label={`场景电台 · ${discover.qishuiScene?.scene || '汽水官方'}`} badge="景" tone="qishuiscene" scenes={QISHUI_SCENE_SCENES} idleText="待播放 · 点▶开始场景电台" loading={discover.qishuiScene == null} />
                    </div>
                  : <div className="note-box">
                      汽水音乐的搜索 / 播放 / 歌词无需登录即可使用；「我的喜欢 / 最近播放」需要扫码登录汽水音乐后才能查看，推荐流与场景电台登录后解锁。
                      <div className="account-list"><AccountCard p="qishui" /></div>
                    </div>)
                : <div className="lx-home">
                    {/* 真实平台榜单（网易/酷狗公开榜单）+ 主题歌单（搜索热度聚合，非官方榜单）。
                        P2-14：榜单首屏即出；主题歌单/热度推荐按需加载，避免冷启动几百请求。 */}
                    <div className="lx-explore">
                      {!!shownBoards.length && <>
                        <div className="lx-group-title">官方榜单 <span>各平台公开榜 · 曲目由落雪音源解析播放</span></div>
                        <div className="discover-area lx-card-grid">
                          {lxBoardCards.map(({ board, tracks, cover, open }) => (
                            <EntryCard key={board.id} icon="♬" tone="hot" title={board.name}
                              sub={`${board.sub} · ${tracks.length} 首`} cover={cover}
                              badge={LX_BOARD_BADGE[board.platform] || { text: '榜单', tone: 'badge-hot' }}
                              onOpen={open} />
                          ))}
                        </div>
                      </>}
                      {lxToplists == null && !shownBoards.length && <div className="lx-hot-loading">榜单加载中…</div>}
                      {lxToplists != null && !shownBoards.length && <div className="lx-hot-loading">该平台暂无榜单，切到「全部」查看</div>}
                      {/* 主题歌单：仅"全部"页显示；未加载时给明确的加载入口 */}
                      {!lxPlatform && <>
                        <div className="lx-group-title">主题歌单 <span>多平台搜索热度聚合 · 非官方榜单</span>
                          {lxThemes != null && !lxThemesLoading && <button className="lx-load-btn" onClick={loadLxThemes} title="重新加载主题歌单"><Icon name="refresh" size={12} />刷新</button>}
                        </div>
                        {lxThemes == null
                          ? <div className="lx-load-slot">
                              <span>按主题聚合全网热歌，点开即加载（首次会发起多组搜索）</span>
                              <button className="soft-btn primary" onClick={loadLxThemes} disabled={lxThemesLoading}>
                                {lxThemesLoading ? '加载中…' : <><Icon name="music" size={14} />加载主题歌单</>}
                              </button>
                            </div>
                          : shownThemes.length > 0
                            ? <div className="discover-area lx-card-grid">
                                {lxThemeCards.map(({ theme, tracks, cover, open }) => (
                                  <EntryCard key={theme.id} icon={theme.icon} tone={theme.tone} title={theme.title}
                                    sub={`${theme.sub} · ${tracks.length} 首`} cover={cover}
                                    badge={{ text: '热度', tone: 'badge-hot' }}
                                    onOpen={open} />
                                ))}
                              </div>
                            : <div className="lx-hot-loading">暂无主题歌单，可点「刷新」重试</div>}
                      </>}
                    </div>
                    <div className="lx-hot">
                      <div className="lx-hot-title">热度推荐 <span>{lxPlatform ? (LX_PLATFORMS.find(([v]) => v === lxPlatform)?.[1] || lxPlatform) + ' · ' : '落雪聚合 · 多平台'}搜索排名加权（非官方榜单）</span></div>
                      {lxHot == null
                        ? <div className="lx-load-slot">
                            <span>按搜索排名聚合全网热歌，点开即加载</span>
                            <button className="soft-btn" onClick={loadLxHot} disabled={lxHotLoading}>
                              {lxHotLoading ? '加载中…' : <><Icon name="refresh" size={14} />加载热度推荐</>}
                            </button>
                          </div>
                        : hotTracks.length === 0
                          ? <Empty icon="♪" text="暂无热门推荐" hint="可点刷新重试，或在顶部搜索" />
                          : <div className="track-list">{hotTracks.map((track, i) =>
                              <TrackRow key={track.key + i} track={track} index={i} active={current?.key === track.key} isPlaying={isPlaying} onPlay={onTrackPlay} listId="lxhot"  onContextMenu={onTrackContext} onDoubleClick={onTrackDouble} drag onDragStart={onDragStartStable} onDragEnd={onDragEndStable} />
                            )}</div>}
                    </div>
                  </div>
            : <div className="track-list">{searchTracks.map((track, i) =>
                <TrackRow key={track.key + i} track={track} index={i} active={current?.key === track.key} isPlaying={isPlaying} onPlay={onTrackPlay} listId={nav}  onContextMenu={onTrackContext} onDoubleClick={onTrackDouble} drag onDragStart={onDragStartStable} onDragEnd={onDragEndStable} />
              )}</div>}
        </>
      )
}
