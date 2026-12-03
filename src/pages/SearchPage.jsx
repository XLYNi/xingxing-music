import { ContentHead, Empty } from '../components/EntryCard.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import { SOURCE_NAME, baseKey, trackUid } from '../lib/trackUtils.js'
import SegLiquid from '../ui/SegLiquid.jsx'
import TrackRow from '../components/TrackRow.jsx'
import VirtualTrackList from '../components/VirtualTrackList.jsx'
import { usePlayerState, usePlayerActions, useSearch } from '../ui/AppContexts.jsx'
export default function SearchPage() {
  const { current, isPlaying } = usePlayerState()
  const {
    onTrackContext,
    onTrackDouble,
    onTrackPlay,
    playAll,
    shuffleAll,
    onDragStartStable,
    onDragEndStable,
  } = usePlayerActions()
  const {
    allFilter,
    clearSearchHistory,
    runSearchFromHistory,
    searchErr,
    searchHistory,
    searchNotice,
    searchRows,
    searchSort,
    searchSources,
    searching,
    searchingMore,
    searchHasMore,
    loadMoreSearch,
    setAllFilter,
    setSearchSort,
  } = useSearch()
  // 全量映射/筛选/排序已在 renderContent 外 memo（searchPool / searchRows / searchSources）
  const tracks = searchRows
  const total = tracks.length
  const presentSources = searchSources
  return (
    <>
      {/* 搜索进行中不再显示自相矛盾的"共 0 首" */}
      <ContentHead title="搜索结果" sub={searching ? '正在全网搜索…' : `全源搜索 · 共 ${total} 首`}>
        <PlayAllButtons tracks={tracks} onPlayAll={playAll} onShuffleAll={shuffleAll} />
      </ContentHead>
      {presentSources.length > 1 && (
        <div className="filter-row">
          <span>来源</span>
          <SegLiquid
            value={allFilter}
            onChange={setAllFilter}
            items={[
              ['', '全部'],
              ...presentSources.map(
                (s) =>
                  /** @type {[string, string]} */ ([
                    s,
                    /** @type {Record<string, string>} */ (SOURCE_NAME)[s] || s,
                  ]),
              ),
            ]}
          />
        </div>
      )}
      {/* 无结果/加载中时排序无意义，整行不渲染，避免两行空白 */}
      {tracks.length > 0 && (
        <div className="filter-row">
          <span>排序</span>
          <SegLiquid
            value={searchSort}
            onChange={setSearchSort}
            items={[
              ['default', '相关度'],
              ['durationAsc', '时长↑'],
              ['durationDesc', '时长↓'],
            ]}
          />
        </div>
      )}
      {searchHistory.length > 0 && (
        <div className="filter-row history-row">
          <span>搜索历史</span>
          {searchHistory.map((h) => (
            <button type="button" key={h} onClick={() => runSearchFromHistory(h)} title={`搜索「${h}」`}>
              {h}
            </button>
          ))}
          <button type="button" className="history-clear" onClick={clearSearchHistory} title="清空搜索历史">
            清空
          </button>
        </div>
      )}
      {searchErr && !tracks.length && <div className="tip-box error">{searchErr}</div>}
      {!searchErr && searchNotice && <div className="tip-box">{searchNotice}</div>}
      {tracks.length === 0 && !searchErr ? (
        <Empty
          icon="⌕"
          text={searching ? '搜索中…' : '在顶部输入歌名搜索'}
          hint="落雪始终搜索；QQ / 网易云 / 汽水登录后才会加入；本地曲库会一起匹配"
        />
      ) : (
        <>
          <VirtualTrackList
            tracks={tracks}
            renderRow={(track, i, extra) => (
              <TrackRow
                key={trackUid(track, i)}
                track={track}
                index={i}
                active={!!current && baseKey(current.key) === baseKey(track.key)}
                isPlaying={isPlaying}
                onPlay={onTrackPlay}
                listId="all"
                onContextMenu={onTrackContext}
                onDoubleClick={onTrackDouble}
                drag
                onDragStart={onDragStartStable}
                onDragEnd={onDragEndStable}
                tabIndex={extra?.tabIndex}
                onNavigate={extra?.onNavigate}
                rowRef={extra?.rowRef}
                setSize={extra?.setSize}
              />
            )}
          />
          {searchHasMore ? (
            <div className="load-more-row">
              <button type="button" className="soft-btn" disabled={searchingMore} onClick={loadMoreSearch}>
                {searchingMore ? '加载中…' : '加载更多'}
              </button>
            </div>
          ) : null}
        </>
      )}
    </>
  )
}
