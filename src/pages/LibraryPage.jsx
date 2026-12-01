import { ContentHead, Empty } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import TrackRow from '../components/TrackRow.jsx'
import VirtualTrackList from '../components/VirtualTrackList.jsx'
import { baseKey, trackUid } from '../lib/trackUtils.js'
import { usePlayer, useLibrary } from '../ui/AppContexts.jsx'
export default function LibraryPage() {
  const {
    current,
    isPlaying,
    onTrackContext,
    onTrackDouble,
    onTrackPlay,
    playAll,
    shuffleAll,
    onDragStartStable,
    onDragEndStable,
  } = usePlayer()
  const { localLibrary, dedupeLibrary, importTracks, removeFromLibrary } = useLibrary()
  // 曲库以持久化的 localLibrary 为准（重启仍在），不再依赖内存队列
  return (
    <>
      <ContentHead title="本地曲库" sub={`${localLibrary.length} 首本地音乐`}>
        <button type="button" className="soft-btn primary" onClick={() => importTracks(false)}>
          <Icon name="plus" size={14} />
          添加文件
        </button>
        <button type="button" className="soft-btn" onClick={() => importTracks(true)}>
          <Icon name="folder" size={14} />
          添加文件夹
        </button>
        {localLibrary.length > 0 && (
          <button type="button" className="soft-btn" onClick={dedupeLibrary}>
            ⊖ 去重
          </button>
        )}
        <PlayAllButtons tracks={localLibrary} onPlayAll={playAll} onShuffleAll={shuffleAll} />
      </ContentHead>
      {localLibrary.length === 0 ? (
        <Empty icon="♫" text="还没有本地音乐" hint="点上方按钮导入，或用顶部搜索在线听歌" />
      ) : (
        <VirtualTrackList
          tracks={localLibrary}
          renderRow={(track, i, extra) => (
            <TrackRow
              key={trackUid(track, i)}
              track={track}
              index={i}
              active={!!current && baseKey(current.key) === baseKey(track.key)}
              isPlaying={isPlaying}
              onPlay={onTrackPlay}
              listId="local"
              onRemove={removeFromLibrary}
              removeLabel="从曲库移除"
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
      )}
    </>
  )
}
