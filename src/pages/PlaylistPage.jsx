import { useCallback, useEffect } from 'react'
import { ContentHead, Empty, EntryCard } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import TrackRow from '../components/TrackRow.jsx'
import VirtualTrackList from '../components/VirtualTrackList.jsx'
import { baseKey, trackUid } from '../lib/trackUtils.js'
import { usePlayer, useLibrary, useUI } from '../ui/AppContexts.jsx'
import { useConfirm } from '../ui/ConfirmDialog.jsx'
export default function PlaylistPage() {
  const {
    contextListsRef,
    current,
    dragIndexRef,
    dragListIdRef,
    dragTrackRef,
    isPlaying,
    onDragEndStable,
    onDropPlaylist,
    onTrackContext,
    onTrackDouble,
    onTrackPlay,
    playAll,
    shuffleAll,
  } = usePlayer()
  const {
    addTracksToPlaylist,
    deletePlaylist,
    detailList,
    myPlaylists,
    removeTrackFromPlaylist,
    setDetailList,
    setPlaylistName,
  } = useLibrary()
  const { setPlaylistDialog } = useUI()
  const confirm = useConfirm()

  /* 「我的歌单」现在是一个固定默认歌单：侧栏点进来直接看到「我的喜欢」的曲目。用户另外建的自建歌单不再和它抢主视图，只在有内容时通过「其他歌单」进入。 */
  const defaultPlaylist = myPlaylists.find((pl) => pl.isDefault) || myPlaylists[0] || null
  const allPlaylistsView = detailList?.kind === 'my-playlist-list'
  const detail = detailList?.kind === 'my-playlist' ? myPlaylists.find((pl) => pl.id === detailList.id) : null
  const missing = detailList?.kind === 'my-playlist' && !detail
  const active = detail || (!detailList ? defaultPlaylist : null)
  const activeId = active?.id
  const listId = active ? 'myplaylist-' + active.id : ''
  const others = myPlaylists.filter((pl) => pl.id !== defaultPlaylist?.id)
  const isDefault = !!active?.isDefault

  // 行级回调必须稳定：内联箭头函数会让 TrackRow 的 memo 对每一行都失效
  const onRowDragStart = useCallback(
    (_e, idx, track) => {
      if (!activeId) return
      dragListIdRef.current = activeId
      dragIndexRef.current = idx
      dragTrackRef.current = track
    },
    [activeId, dragListIdRef, dragIndexRef, dragTrackRef],
  )
  const onRowRemove = useCallback(
    (idx) => {
      if (activeId) removeTrackFromPlaylist(activeId, idx)
    },
    [activeId, removeTrackFromPlaylist],
  )
  // 同一歌单内拖拽是排序；从搜索结果/队列/别的歌单拖进来是“加入歌单”。
  // 源不是本歌单时，绝不能把源列表下标交给 moveTrackInPlaylist。
  const onRowDrop = useCallback(
    (e, idx) => {
      if (!activeId) return
      const srcList = dragListIdRef.current
      if (srcList !== activeId) {
        const track = dragTrackRef.current
        if (track) addTracksToPlaylist(activeId, [track])
        return
      }
      onDropPlaylist(e, idx)
    },
    [activeId, addTracksToPlaylist, dragListIdRef, dragTrackRef, onDropPlaylist],
  )
  // 登记歌单列表：必须放在条件 return 之前（hook 不能进分支），且写在 effect 里，不在 render 体里改共享 ref。
  useEffect(() => {
    if (!listId || !active) return undefined
    const lists = contextListsRef.current
    lists[listId] = active.tracks
    // 离开歌单/切到别的歌单后旧 listId 映射必须摘掉，否则切歌仍能引用已删歌单。
    return () => {
      if (lists[listId] === active.tracks) delete lists[listId]
    }
  }, [listId, active, contextListsRef])

  const openCreate = () => {
    setPlaylistDialog({ mode: 'create' })
    setPlaylistName('')
  }

  if (missing) {
    return (
      <>
        <ContentHead title="歌单不存在" sub="可能已在另一处被删除">
          <button type="button" className="soft-btn" onClick={() => setDetailList(null)}>
            <Icon name="chevronLeft" size={14} />
            返回我的喜欢
          </button>
        </ContentHead>
        <Empty icon="♡" text="这个歌单已经不在了" hint="返回我的喜欢继续听歌" />
      </>
    )
  }

  /* 自建歌单的次要入口：默认歌单之外还有自建歌单时才出现。 */
  if (allPlaylistsView) {
    return (
      <>
        <ContentHead title="其他歌单" sub={`${others.length} 个自建歌单 · 本地保存`}>
          <button type="button" className="soft-btn" onClick={() => setDetailList(null)}>
            <Icon name="chevronLeft" size={14} />
            返回我的喜欢
          </button>
          <button type="button" className="soft-btn" onClick={openCreate}>
            <Icon name="plus" size={14} />
            新建歌单
          </button>
        </ContentHead>
        <div className="discover-area lx-card-grid">
          {others.map((pl) => (
            <EntryCard
              key={pl.id}
              icon="♡"
              title={pl.name}
              sub={`${pl.tracks.length} 首 · 自建`}
              cover={pl.tracks[0]?.image}
              badge={{ text: `${pl.tracks.length} 首`, tone: 'badge-hot' }}
              onOpen={() => setDetailList({ kind: 'my-playlist', id: pl.id })}
            />
          ))}
          <EntryCard
            icon="plus"
            title="新建歌单"
            sub="创建一份自己的歌单"
            showOpen={false}
            onOpen={openCreate}
          />
        </div>
      </>
    )
  }

  if (active) {
    return (
      <>
        <ContentHead
          title={active.name}
          sub={`共 ${active.tracks.length} 首 · ${isDefault ? '默认歌单' : '自建歌单'}`}
        >
          {!isDefault && (
            <button type="button" className="soft-btn" onClick={() => setDetailList(null)}>
              <Icon name="chevronLeft" size={14} />
              返回我的喜欢
            </button>
          )}
          {!isDefault && (
            <button
              type="button"
              className="soft-btn"
              onClick={() => {
                setPlaylistDialog({ mode: 'rename', id: active.id })
                setPlaylistName(active.name)
              }}
            >
              ✎ 改名
            </button>
          )}
          {!isDefault && (
            <button
              type="button"
              className="soft-btn"
              onClick={async () => {
                if (
                  await confirm({
                    title: '删除歌单？',
                    message: `「${active.name}」及其中的 ${active.tracks.length} 首歌曲列表将被删除，此操作不可撤销。`,
                    confirmText: '删除',
                    danger: true,
                  })
                ) {
                  deletePlaylist(active.id)
                  setDetailList(null)
                }
              }}
            >
              🗑 删除
            </button>
          )}
          {isDefault && others.length > 0 && (
            <button
              type="button"
              className="soft-btn"
              onClick={() => setDetailList({ kind: 'my-playlist-list' })}
            >
              <Icon name="list" size={14} />
              其他歌单
            </button>
          )}
          <PlayAllButtons tracks={active.tracks} onPlayAll={playAll} onShuffleAll={shuffleAll} />
        </ContentHead>
        {active.tracks.length === 0 ? (
          isDefault ? (
            <Empty icon="♡" text="还没有喜欢的歌" hint="在任意歌曲上右键「加入歌单」→「我的喜欢」" />
          ) : (
            <Empty icon="♡" text="歌单还是空的" hint="在任意歌曲上右键「加入歌单」，或从本地曲库添加" />
          )
        ) : (
          <VirtualTrackList
            tracks={active.tracks}
            renderRow={(track, i, extra) => (
              <TrackRow
                key={trackUid(track, i)}
                track={track}
                index={i}
                active={!!current && baseKey(current.key) === baseKey(track.key)}
                isPlaying={isPlaying}
                onPlay={onTrackPlay}
                listId={listId}
                onRemove={onRowRemove}
                removeLabel={isDefault ? '从我的喜欢移除' : '从歌单移除'}
                drag
                onDragStart={onRowDragStart}
                onDrop={onRowDrop}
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

  return <Empty icon="♡" text="暂时没有歌单" hint="重新打开应用后再试" />
}
