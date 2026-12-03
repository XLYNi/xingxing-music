import { useCallback, useEffect } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import TrackRow from '../components/TrackRow.jsx'
import VirtualTrackList from '../components/VirtualTrackList.jsx'
import { baseKey, trackUid } from '../lib/trackUtils.js'
import { usePlayerState, usePlayerActions, useAppActions } from '../ui/AppContexts.jsx'
import { useConfirm } from '../ui/ConfirmDialog.jsx'
export default function QueuePage() {
  const { current, isPlaying, playlist, queueSelectMode, queueSelected } = usePlayerState()
  const {
    clearQueue,
    confirmRemoveFromQueue,
    onDragEndStable,
    onDragStartStable,
    onDropQueue,
    onTrackContext,
    onTrackDouble,
    onTrackPlay,
    removeSelectedFromQueue,
    setQueueSelectMode,
    setQueueSelected,
    toggleQueueSelect,
  } = usePlayerActions()
  const { setAddToPlaylistFor } = useAppActions()
  const confirm = useConfirm()
  // 批量选择用“实例下标”而不是曲目 key：同一首歌可以在队列里出现多次，
  // 用 key 会把重复项一起选中/删除。管理模式下禁止拖拽，下标在本次选择期间稳定。
  const allSelected = playlist.length > 0 && queueSelected.size === playlist.length
  const toggleAt = useCallback((/** @type {number} */ i) => toggleQueueSelect(i), [toggleQueueSelect])
  // 队列增删后，把越界的实例下标从批量选择里摘掉；队列清空时退出批量管理。
  useEffect(() => {
    setQueueSelected((/** @type {Set<number>} */ prev) => {
      if (!prev.size) return prev
      const next = new Set(
        [...prev].filter((/** @type {number} */ i) => Number.isInteger(i) && i >= 0 && i < playlist.length),
      )
      return next.size === prev.size ? prev : next
    })
    if (!playlist.length) setQueueSelectMode(false)
  }, [playlist, setQueueSelectMode, setQueueSelected])
  return (
    <>
      <ContentHead
        title="播放队列"
        sub={`${playlist.length} 首 · 点击切换${playlist.length ? ' · 可拖动排序' : ''}`}
      >
        {playlist.length > 0 && (
          <>
            <button
              type="button"
              className={`soft-btn ${queueSelectMode ? 'primary' : ''}`}
              onClick={() => {
                setQueueSelectMode((/** @type {boolean} */ v) => !v)
                setQueueSelected(new Set())
              }}
            >
              {queueSelectMode ? '退出管理' : '批量管理'}
            </button>
            {queueSelectMode && (
              <>
                <button
                  type="button"
                  className="soft-btn"
                  onClick={() =>
                    setQueueSelected(
                      allSelected
                        ? new Set()
                        : new Set(playlist.map((/** @type {any} */ _, /** @type {number} */ i) => i)),
                    )
                  }
                >
                  {allSelected ? '取消全选' : '全选'}
                </button>
                <button
                  type="button"
                  className="soft-btn danger"
                  disabled={!queueSelected.size}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: '移除所选歌曲？',
                        message: `将从当前播放队列移除选中的 ${queueSelected.size} 首歌。`,
                        confirmText: '移除',
                        danger: true,
                      })
                    )
                      removeSelectedFromQueue([...queueSelected])
                  }}
                >
                  <Icon name="trash" size={14} />
                  删除所选 {queueSelected.size ? `(${queueSelected.size})` : ''}
                </button>
                <button
                  type="button"
                  className="soft-btn"
                  disabled={!queueSelected.size}
                  onClick={() => {
                    setAddToPlaylistFor(
                      playlist.filter((/** @type {any} */ _, /** @type {number} */ i) =>
                        queueSelected.has(i),
                      ),
                    )
                    setQueueSelected(new Set())
                    setQueueSelectMode(false)
                  }}
                >
                  存成歌单
                </button>
              </>
            )}
            {!queueSelectMode && (
              <button
                type="button"
                className="soft-btn danger"
                onClick={async () => {
                  if (
                    await confirm({
                      title: '清空播放队列？',
                      message: `队列中的 ${playlist.length} 首歌将全部移除，此操作不可撤销。`,
                      confirmText: '清空',
                      danger: true,
                    })
                  )
                    clearQueue()
                }}
              >
                清空队列
              </button>
            )}
          </>
        )}
      </ContentHead>
      {playlist.length === 0 ? (
        <Empty icon="≡" text="队列是空的" hint="导入本地音乐，或搜索在线歌曲" />
      ) : (
        <VirtualTrackList
          tracks={playlist}
          className="queue-list"
          renderRow={(track, i, extra) => (
            <TrackRow
              key={trackUid(track, i)}
              track={track}
              index={i}
              active={!!current && baseKey(current.key) === baseKey(track.key)}
              isPlaying={isPlaying}
              onPlay={onTrackPlay}
              listId="queue"
              onRemove={queueSelectMode ? undefined : confirmRemoveFromQueue}
              selectMode={queueSelectMode}
              selected={queueSelected.has(i)}
              onToggleSelect={toggleAt}
              drag={!queueSelectMode}
              onDragStart={onDragStartStable}
              onDrop={onDropQueue}
              onDragEnd={onDragEndStable}
              onContextMenu={onTrackContext}
              onDoubleClick={onTrackDouble}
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
