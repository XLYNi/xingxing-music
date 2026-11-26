// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）
// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量
import { useEffect } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import TrackRow from '../components/TrackRow.jsx'
import { trackUid } from '../lib/trackUtils.js'
export default function QueuePage(p) {
  const { clearQueue, confirmRemoveFromQueue, contextListsRef, current, isPlaying, onDragEndStable, onDragStartStable, onDropQueue, onTrackContext, onTrackDouble, onTrackPlay, playlist, queueSelectMode, queueSelected, removeSelectedFromQueue, setAddToPlaylistFor, setQueueSelectMode, setQueueSelected, toggleQueueSelect } = p
      // 登记播放上下文列表：写在 effect 里（commit 之后），不在 render 体里改共享 ref
      useEffect(() => { contextListsRef.current.queue = playlist }, [playlist, contextListsRef])
      return (
        <>
          <ContentHead title="播放队列" sub={`${playlist.length} 首 · 点击切换${playlist.length ? ' · 可拖动排序' : ''}`}>
            {playlist.length > 0 && <>
              <button className={`soft-btn ${queueSelectMode ? 'primary' : ''}`} onClick={() => {
                setQueueSelectMode((v) => !v); setQueueSelected(new Set())
              }}>{queueSelectMode ? '退出管理' : '批量管理'}</button>
              {queueSelectMode && <>
                <button className="soft-btn" onClick={() => setQueueSelected(queueSelected.size === playlist.length ? new Set() : new Set(playlist.map((_, i) => i)))}>
                  {queueSelected.size === playlist.length ? '取消全选' : '全选'}
                </button>
                <button className="soft-btn danger" disabled={!queueSelected.size} onClick={() => removeSelectedFromQueue([...queueSelected])}><Icon name="trash" size={14} />删除所选 {queueSelected.size ? `(${queueSelected.size})` : ''}</button>
                <button className="soft-btn" disabled={!queueSelected.size} onClick={() => {
                  setAddToPlaylistFor(playlist.filter((_, i) => queueSelected.has(i)))
                  setQueueSelected(new Set()); setQueueSelectMode(false)
                }}>存成歌单</button>
              </>}
              {!queueSelectMode && <button className="soft-btn danger" onClick={() => {
                if (window.confirm(`确定清空队列中的 ${playlist.length} 首歌？此操作不可撤销。`)) clearQueue()
              }}>清空队列</button>}
            </>}
          </ContentHead>
          {playlist.length === 0
            ? <Empty icon="≡" text="队列是空的" hint="导入本地音乐，或搜索在线歌曲" />
            : <div className="track-list queue-list">{playlist.map((track, i) =>
                <TrackRow key={trackUid(track)} track={track} index={i} active={current?.key === track.key}
                  isPlaying={isPlaying} onPlay={onTrackPlay} listId="queue"
                  onRemove={queueSelectMode ? undefined : confirmRemoveFromQueue}
                  selectMode={queueSelectMode} selected={queueSelected.has(i)}
                  onToggleSelect={toggleQueueSelect}
                  drag={!queueSelectMode}
                  onDragStart={onDragStartStable}
                  onDrop={onDropQueue}
                  onDragEnd={onDragEndStable}
                  onContextMenu={onTrackContext} onDoubleClick={onTrackDouble} />
              )}</div>}
        </>
      )
}
