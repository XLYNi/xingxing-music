/*
 * 落雪来源首页：官方榜单卡片 + 主题歌单（搜索热度聚合）+ 热度推荐列表。
 * 官方榜单快照秒出；主题歌单/热度推荐进页默认加载，先骨架后渐进上屏。
 */
import { useEffect, useRef, useState } from 'react'
import { EntryCard, Empty } from '../components/EntryCard.jsx'
import LxFreshBar from '../components/LxFreshBar.jsx'
import Icon from '../ui/Icon.jsx'
import TrackRow from '../components/TrackRow.jsx'
import useScrollEnd from '../hooks/useScrollEnd.js'
import { LX_BOARD_BADGE, LX_PLATFORMS, baseKey, trackUid } from '../lib/trackUtils.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FeedBoard} FeedBoard */
/** @typedef {{ board: FeedBoard, count: number, cover?: string | null, open: () => void }} BoardCard */
/** @typedef {{ theme: FeedBoard, count: number, cover?: string | null, open: () => void }} ThemeCard */

/*
 * 热度推荐一次只挂一屏多一点的行数：三个热词 × 四平台 × 100 首去重后能到 500+ 行，
 * 全量挂载会让切页那一下同步建出上千个节点，胶囊动画正好被卡住。其余行按需追加。
 */
const HOT_PAGE_SIZE = 24
const HOT_PAGE_STEP = 60

/**
 * @param {{
 *   shownBoards: FeedBoard[],
 *   lxBoardCards: BoardCard[],
 *   lxToplists: FeedBoard[] | null,
 *   lxUpdatedAt: number,
 *   lxRefreshing: boolean,
 *   refreshLx: (force?: boolean) => void,
 *   lxPlatform: string | null,
 *   lxThemes: FeedBoard[] | null,
 *   lxThemesLoading: boolean,
 *   loadLxThemes: () => void,
 *   shownThemes: FeedBoard[],
 *   lxThemeCards: ThemeCard[],
 *   lxHot: Track[] | null,
 *   hotTracks: Track[],
 *   lxHotLoading: boolean,
 *   loadLxHot: () => void,
 *   current: Track | null,
 *   isPlaying: boolean,
 *   onTrackPlay: (listId: string, index: number) => void,
 *   onTrackContext: (e: { clientX: number, clientY: number }, track: Track, index: number, listId: string) => void,
 *   onTrackDouble: (track: Track) => void,
 *   onDragStartStable: (e: import('react').DragEvent, idx: number, track: Track, listId: string) => void,
 *   onDragEndStable: () => void,
 * }} props
 */
export default function LxHomeSection({
  shownBoards,
  lxBoardCards,
  lxToplists,
  lxUpdatedAt,
  lxRefreshing,
  refreshLx,
  lxPlatform,
  lxThemes,
  lxThemesLoading,
  loadLxThemes,
  shownThemes,
  lxThemeCards,
  lxHot,
  hotTracks,
  lxHotLoading,
  loadLxHot,
  current,
  isPlaying,
  onTrackPlay,
  onTrackContext,
  onTrackDouble,
  onDragStartStable,
  onDragEndStable,
}) {
  // 热度推荐分批上屏；切平台或重新加载（hotTracks 换新数组）时回到第一批
  const [hotShown, setHotShown] = useState(HOT_PAGE_SIZE)
  useEffect(() => {
    setHotShown(HOT_PAGE_SIZE)
  }, [hotTracks])
  // 热度推荐不再用"加载更多"按钮：滚到列表底部自动追加一批，追加量仍是 HOT_PAGE_STEP。
  // 真正滚动的是外层 .lx-home（它带 overflow-y:auto）；内层 .track-list 只负责铺行，
  // 挂在内层上会收不到 scroll 事件，鼠标停在列表上时还可能把滚轮吃掉。
  const homeRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  useScrollEnd(homeRef, {
    enabled: hotTracks.length > hotShown,
    itemCount: hotShown,
    onEnd: () => setHotShown((n) => Math.min(n + HOT_PAGE_STEP, hotTracks.length)),
  })
  const hotVisible = hotTracks.length > hotShown ? hotTracks.slice(0, hotShown) : hotTracks
  return (
    <div ref={homeRef} className="lx-home">
      <LxFreshBar at={lxUpdatedAt} loading={lxRefreshing} onRefresh={() => refreshLx(true)} />
      {/* 真实平台榜单（网易/酷狗公开榜单）+ 主题歌单（搜索热度聚合，非官方榜单）。
                官方榜单/主题歌单/热度推荐按 10 分钟 TTL 复用，进页或回到前台时过期才重拉。 */}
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
                <button type="button" className="lx-load-btn" onClick={loadLxThemes} title="重新加载主题歌单">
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
          <div className="track-list" role="list" aria-label="歌曲列表">
            {hotVisible.map((track, i) => (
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
}
