import { useCallback, useEffect, useState } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import TrackRow from '../components/TrackRow.jsx'
import VirtualTrackList from '../components/VirtualTrackList.jsx'
import { baseKey, trackUid } from '../lib/trackUtils.js'
import { hasTrackPayload } from '../lib/dragTypes.js'
import {
  usePlayerState,
  usePlayerActions,
  useQueue,
  useQueueSelection,
  useAppActions,
} from '../ui/AppContexts.jsx'
import { useConfirm } from '../ui/ConfirmDialog.jsx'
export default function QueuePage() {
  const { current, isPlaying } = usePlayerState()
  const { playlist } = useQueue()
  const { queueSelected, queueSelectMode } = useQueueSelection()
  const {
    clearQueue,
    confirmRemoveFromQueue,
    moveTracksToSlot,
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
  // 排序结果对键盘/读屏用户没有可见反馈，单独留一条只读屏能听到的状态行。
  const [dropNotice, setDropNotice] = useState('')
  // 正在拖的行下标：虚拟列表靠它把源行锁在 DOM 里，否则窗口一换源行被卸载，拖动当场断掉。
  const [dragIndex, setDragIndex] = useState(/** @type {number | null} */ (null))
  const handleDragStart = useCallback(
    (
      /** @type {import('react').DragEvent<Element>} */ e,
      /** @type {number} */ i,
      /** @type {import('../types/models').Track} */ track,
      /** @type {string} */ listId,
    ) => {
      setDragIndex(i)
      onDragStartStable(e, i, track, listId)
    },
    [onDragStartStable],
  )
  const handleDragEnd = useCallback(() => {
    setDragIndex(null)
    onDragEndStable()
  }, [onDragEndStable])
  const handleDropQueue = useCallback(
    (
      /** @type {import('react').DragEvent<Element>} */ e,
      /** @type {number} */ i,
      /** @type {'before' | 'after' | undefined} */ edge,
    ) => {
      setDragIndex(null)
      // 多选模式下拖的是整批：落点前后仍按画出来的那条线算，整块搬、块内顺序不动。
      // 判定用"拖起来的那一行是否在选中集里"，所以落到未选中的行上也照样整批移动。
      if (queueSelectMode && queueSelected.size > 1 && dragIndex !== null && queueSelected.has(dragIndex)) {
        const moved = moveTracksToSlot([...queueSelected], i + (edge === 'after' ? 1 : 0))
        if (moved) {
          // 选择集跟着搬过去的曲目走，接着还能继续批量操作
          setQueueSelected(new Set(moved))
          setDropNotice(`已移动 ${moved.length} 首`)
        }
        return
      }
      const landed = onDropQueue(e, i, edge)
      if (typeof landed === 'number' && landed >= 0) setDropNotice(`已移动到第 ${landed + 1} 位`)
    },
    [dragIndex, moveTracksToSlot, onDropQueue, queueSelectMode, queueSelected, setQueueSelected],
  )
  // 列表末尾的空白：拖到最后一首下面 = 插到队尾（这条以前完全没落点，拖过去像被吞掉）
  const handleDropAtEnd = useCallback(
    (/** @type {import('react').DragEvent<HTMLDivElement>} */ e) => {
      const internal = dragIndex !== null
      setDragIndex(null)
      const landed = onDropQueue(e, playlist.length)
      if (typeof landed === 'number' && landed >= 0) {
        setDropNotice(internal ? `已移动到第 ${landed + 1} 位` : `已加入队列，排在第 ${landed + 1} 位`)
      }
    },
    [dragIndex, onDropQueue, playlist.length],
  )
  // 空队列本身就是落点：这里是"队列空了以后唯一能直接拖进来的地方"
  const emptyDropProps = {
    onDragOver: (/** @type {import('react').DragEvent<HTMLDivElement>} */ e) => {
      if (!hasTrackPayload(e.dataTransfer)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    },
    onDrop: (/** @type {import('react').DragEvent<HTMLDivElement>} */ e) => {
      if (!hasTrackPayload(e.dataTransfer)) return
      e.preventDefault()
      const landed = onDropQueue(e, 0)
      if (landed !== null) setDropNotice('已加入队列')
    },
  }
  // 批量选择用“实例下标”而不是曲目 key：同一首歌可以在队列里出现多次，
  // 用 key 会把重复项一起选中/删除。下标在本次选择期间稳定。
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
      <p className="sr-only" role="status" aria-live="polite">
        {dropNotice}
      </p>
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
                    setQueueSelected(allSelected ? new Set() : new Set(playlist.map((_, i) => i)))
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
                    setAddToPlaylistFor(playlist.filter((_, i) => queueSelected.has(i)))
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
        <Empty icon="≡" text="队列是空的" hint="导入本地音乐，或搜索在线歌曲" dropProps={emptyDropProps} />
      ) : (
        <VirtualTrackList
          tracks={playlist}
          className="queue-list"
          pinIndex={dragIndex}
          onDropAtEnd={handleDropAtEnd}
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
              // 多选时只允许拖"已选中"的行：拖整批才符合批量管理的语义，
              // 拖未选中的行会让人以为整批都过去了。
              drag={!queueSelectMode || queueSelected.has(i)}
              onDragStart={handleDragStart}
              onDrop={handleDropQueue}
              onDragEnd={handleDragEnd}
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
