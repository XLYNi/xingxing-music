// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）
// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量
import { useEffect } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import TrackRow from '../components/TrackRow.jsx'
export default function LibraryPage(p) {
  const { contextListsRef, current, dedupeLibrary, importTracks, isPlaying, localLibrary, onTrackContext, onTrackDouble, onTrackPlay, playAll, removeFromLibrary, shuffleAll, onDragStartStable, onDragEndStable } = p
      // N-P1-07/K-01：曲库以持久化的 localLibrary 为准（重启仍在），不再依赖内存队列
      const local = localLibrary
      useEffect(() => { contextListsRef.current.local = local }, [local, contextListsRef])
      return (
        <>
          <ContentHead title="本地曲库" sub={`${local.length} 首本地音乐`}>
            <button className="soft-btn primary" onClick={() => importTracks(false)}><Icon name="plus" size={14} />添加文件</button>
            <button className="soft-btn" onClick={() => importTracks(true)}><Icon name="folder" size={14} />添加文件夹</button>
            {local.length > 0 && <button className="soft-btn" onClick={dedupeLibrary}>⊖ 去重</button>}
            <PlayAllButtons tracks={local} onPlayAll={playAll} onShuffleAll={shuffleAll} />
          </ContentHead>
          {local.length === 0
            ? <Empty icon="♫" text="还没有本地音乐" hint="点上方按钮导入，或用顶部搜索在线听歌" />
            : <div className="track-list">{local.map((track, i) =>
                <TrackRow key={track.key} track={track} index={i} active={current?.key === track.key}
                  isPlaying={isPlaying} onPlay={onTrackPlay} listId="local"
                  onRemove={removeFromLibrary} removeLabel="从曲库移除"
                  onContextMenu={onTrackContext} onDoubleClick={onTrackDouble}
                  drag onDragStart={onDragStartStable} onDragEnd={onDragEndStable} />
              )}</div>}
        </>
      )
}
