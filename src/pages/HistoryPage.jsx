import { ContentHead, Empty } from '../components/EntryCard.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import TrackRow from '../components/TrackRow.jsx'
import { baseKey, trackUid } from '../lib/trackUtils.js'
import {
  usePlayerState,
  usePlayerActions,
  useHistory,
  useNavigation,
  useAppActions,
} from '../ui/AppContexts.jsx'
import { useConfirm } from '../ui/ConfirmDialog.jsx'
export default function HistoryPage() {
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
  const { history, setHistory } = useHistory()
  const { focusSearch } = useNavigation()
  const { setToast } = useAppActions()
  const confirm = useConfirm()
  return (
    <>
      <ContentHead title="最近播放" sub={`${history.length} 首`}>
        {history.length > 0 && (
          <button
            type="button"
            className="soft-btn"
            onClick={async () => {
              if (
                await confirm({
                  title: '清空播放历史？',
                  message: `将移除 ${history.length} 条播放记录，此操作不可撤销。`,
                  confirmText: '清空',
                  danger: true,
                })
              ) {
                setHistory([])
                setToast({ text: '已清空播放历史' })
              }
            }}
          >
            清空历史
          </button>
        )}
        <PlayAllButtons tracks={history} onPlayAll={playAll} onShuffleAll={shuffleAll} />
      </ContentHead>
      {history.length === 0 ? (
        <Empty
          icon="◷"
          text="还没有播放记录"
          hint="播放过的歌曲会出现在这里"
          action={
            <button type="button" className="soft-btn primary" onClick={focusSearch}>
              ⌕ 去搜索歌曲
            </button>
          }
        />
      ) : (
        <div className="track-list">
          {history.map((/** @type {any} */ track, /** @type {number} */ i) => (
            <TrackRow
              key={trackUid(track, i)}
              track={track}
              index={i}
              active={!!current && baseKey(current.key) === baseKey(track.key)}
              isPlaying={isPlaying}
              onPlay={onTrackPlay}
              listId="history"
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
