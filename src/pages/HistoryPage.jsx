// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）
// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量
import { useEffect } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import TrackRow from '../components/TrackRow.jsx'
export default function HistoryPage(p) {
  const { contextListsRef, current, history, isPlaying, onTrackContext, onTrackDouble, onTrackPlay, playAll, setHistory, shuffleAll, onDragStartStable, onDragEndStable } = p
      useEffect(() => { contextListsRef.current.history = history }, [history, contextListsRef])
      return (
        <>
          <ContentHead title="最近播放" sub={`${history.length} 首 · 本地记录`}>
            {history.length > 0 && <button className="soft-btn" onClick={() => { setHistory([]); try { localStorage.removeItem('xx-history') } catch (_) {} }}>清空历史</button>}
            <PlayAllButtons tracks={history} onPlayAll={playAll} onShuffleAll={shuffleAll} />
          </ContentHead>
          {history.length === 0
            ? <Empty icon="◷" text="还没有播放记录" hint="播放过的歌曲会出现在这里" />
            : <div className="track-list">{history.map((track, i) =>
                <TrackRow key={track.key + i} track={track} index={i} active={current?.key === track.key} isPlaying={isPlaying} onPlay={onTrackPlay} listId="history"  onContextMenu={onTrackContext} onDoubleClick={onTrackDouble} drag onDragStart={onDragStartStable} onDragEnd={onDragEndStable} />
              )}</div>}
        </>
      )
}
