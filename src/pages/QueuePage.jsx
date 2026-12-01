import { useCallback, useEffect } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import TrackRow from '../components/TrackRow.jsx'
import VirtualTrackList from '../components/VirtualTrackList.jsx'
import { baseKey, trackUid } from '../lib/trackUtils.js'
import { usePlayer, useUI } from '../ui/AppContexts.jsx'
import { useConfirm } from '../ui/ConfirmDialog.jsx'
export default function QueuePage() {
  const {
    clearQueue,
    confirmRemoveFromQueue,
    current,
    isPlaying,
    onDragEndStable,
    onDragStartStable,
    onDropQueue,
    onTrackContext,
    onTrackDouble,
    onTrackPlay,
    playlist,
    queueSelectMode,
    queueSelected,
    removeSelectedFromQueue,
    setQueueSelectMode,
    setQueueSelected,
    toggleQueueSelect,
  } = usePlayer()
  const { setAddToPlaylistFor } = useUI()
  const confirm = useConfirm()
  // 全选按“可选 key 集合”判断，不能拿数组长度比较——
  // 队列可能有重复 key/空 key，Set 去重后数量不等于 playlist.length。
  const selectableKeys = new Set(playlist.map((t) => t.key).filter(Boolean))
  const allSelected = selectableKeys.size > 0 && queueSelected.size === selectableKeys.size
  const toggleAt = useCallback((i) => toggleQueueSelect(playlist[i]?.key), [playlist, toggleQueueSelect])
  // 队列增删/排序后，把已不存在的 key 从批量选择里摘掉，避免“删除所选”计数与
  // 实际列表脱节；选择被清空时自动退出批量管理。
  useEffect(() => {
    setQueueSelected((prev) => {
      if (!prev.size) return prev
      const alive = new Set(playlist.map((t) => t.key))
      const next = new Set([...prev].filter((k) => alive.has(k)))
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
                setQueueSelectMode((v) => !v)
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
                  onClick={() => setQueueSelected(allSelected ? new Set() : new Set(selectableKeys))}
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
                    setAddToPlaylistFor(playlist.filter((t) => queueSelected.has(t.key)))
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
              selected={queueSelected.has(track.key)}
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
