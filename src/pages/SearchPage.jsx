// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）
// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量
import { useEffect } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import { SOURCE_NAME } from '../lib/trackUtils.js'
import SegLiquid from '../ui/SegLiquid.jsx'
import TrackRow from '../components/TrackRow.jsx'
export default function SearchPage(p) {
  const { allFilter, clearSearchHistory, contextListsRef, current, isPlaying, onTrackContext, onTrackDouble, onTrackPlay, playAll, runSearchFromHistory, searchErr, searchHistory, searchNotice, searchRows, searchSort, searchSources, searching, setAllFilter, setSearchSort, shuffleAll, onDragStartStable, onDragEndStable } = p
      // 全量映射/筛选/排序已在 renderContent 外 memo（searchPool / searchRows / searchSources）
      const tracks = searchRows
      useEffect(() => { contextListsRef.current.all = tracks }, [tracks, contextListsRef])
      const total = tracks.length
      const presentSources = searchSources
      return (
        <>
          {/* N16-11：搜索进行中不再显示自相矛盾的"共 0 首" */}
          <ContentHead title="搜索结果" sub={searching ? '正在全网搜索…' : `全源搜索 · 共 ${total} 首`}>
            <PlayAllButtons tracks={tracks} onPlayAll={playAll} onShuffleAll={shuffleAll} />
          </ContentHead>
          {presentSources.length > 1 && (
            <div className="filter-row">
              <span>来源</span>
              <SegLiquid
                value={allFilter}
                onChange={setAllFilter}
                items={[['', '全部'], ...presentSources.map((s) => [s, SOURCE_NAME[s] || s])]}
              />
            </div>
          )}
          {/* N16-12：无结果/加载中时排序无意义，禁用按钮避免假反馈 */}
          <div className="filter-row">
            <span>排序</span>
            <SegLiquid
              value={searchSort}
              onChange={setSearchSort}
              disabled={!tracks.length}
              items={[['default', '相关度'], ['durationAsc', '时长↑'], ['durationDesc', '时长↓']]}
            />
          </div>
          {searchHistory.length > 0 && (
            <div className="filter-row history-row">
              <span>搜索历史</span>
              {searchHistory.map((h) => (
                <button key={h} onClick={() => runSearchFromHistory(h)} title={`搜索「${h}」`}>{h}</button>
              ))}
              <button className="history-clear" onClick={clearSearchHistory} title="清空搜索历史">清空</button>
            </div>
          )}
          {searchErr && <div className="tip-box error">{searchErr}</div>}
          {!searchErr && searchNotice && <div className="tip-box">{searchNotice}</div>}
          {tracks.length === 0 && !searchErr
            ? <Empty icon="⌕" text={searching ? '搜索中…' : '在顶部输入歌名搜索'} hint="同时搜索 QQ / 网易 / 酷我 / 酷狗 / 汽水音乐" />
            : <div className="track-list">{tracks.map((track, i) =>
                <TrackRow key={track.key + i} track={track} index={i} active={current?.key === track.key} isPlaying={isPlaying} onPlay={onTrackPlay} listId="all"  onContextMenu={onTrackContext} onDoubleClick={onTrackDouble} drag onDragStart={onDragStartStable} onDragEnd={onDragEndStable} />
              )}</div>}
        </>
      )
}
