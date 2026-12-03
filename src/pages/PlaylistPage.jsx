import { useCallback, useEffect, useRef, useState } from 'react'
import { ContentHead, Empty, EntryCard } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import TrackRow from '../components/TrackRow.jsx'
import VirtualTrackList from '../components/VirtualTrackList.jsx'
import { baseKey, trackUid } from '../lib/trackUtils.js'
import { usePlayerState, usePlayerActions, useLibrary, useAppActions } from '../ui/AppContexts.jsx'
import { useConfirm } from '../ui/ConfirmDialog.jsx'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('react').DragEvent<Element>} DragEvent */
/** @typedef {{ id: string, name: string, isDefault?: boolean, cover?: string, tracks: Track[] }} Playlist */

/** @param {Track} track @param {number} i */
const trackKeyOf = (track, i) => track?.key || track?.mid || track?.id || track?.title || String(i)

export default function PlaylistPage() {
  const { current, isPlaying } = usePlayerState()
  const {
    contextListsRef,
    dragIndexRef,
    dragListIdRef,
    dragTrackRef,
    onDragEndStable,
    onDropPlaylist,
    onTrackContext,
    onTrackDouble,
    onTrackPlay,
    playAll,
    shuffleAll,
  } = usePlayerActions()
  const {
    addTracksToPlaylist,
    deletePlaylist,
    detailList,
    myPlaylists,
    removeTrackFromPlaylist,
    removeTracksFromPlaylist,
    setDetailList,
    setPlaylistName,
    setPlaylistCover,
    importPlaylist,
  } = useLibrary()
  const { setPlaylistDialog, setToast } = useAppActions()
  const confirm = useConfirm()
  const coverInputRef = useRef(/** @type {HTMLInputElement | null} */ (null))
  const importInputRef = useRef(/** @type {HTMLInputElement | null} */ (null))
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState(() => new Set(/** @type {string[]} */ ([])))

  /* 「我的歌单」现在是一个固定默认歌单：侧栏点进来直接看到「我的喜欢」的曲目。用户另外建的自建歌单不再和它抢主视图，只在有内容时通过「其他歌单」进入。 */
  const defaultPlaylist =
    myPlaylists.find((/** @type {Playlist} */ pl) => pl.isDefault) || myPlaylists[0] || null
  const allPlaylistsView = detailList?.kind === 'my-playlist-list'
  const detail =
    detailList?.kind === 'my-playlist'
      ? myPlaylists.find((/** @type {Playlist} */ pl) => pl.id === detailList.id)
      : null
  const missing = detailList?.kind === 'my-playlist' && !detail
  const active = detail || (!detailList ? defaultPlaylist : null)
  const activeId = active?.id
  const listId = active ? 'myplaylist-' + active.id : ''
  const others = myPlaylists.filter((/** @type {Playlist} */ pl) => pl.id !== defaultPlaylist?.id)
  const isDefault = !!active?.isDefault
  const activeTracks = active?.tracks || []
  const allSelected =
    activeTracks.length > 0 &&
    activeTracks.every((/** @type {Track} */ track, /** @type {number} */ i) =>
      selected.has(trackKeyOf(track, i)),
    )

  // 行级回调必须稳定：内联箭头函数会让 TrackRow 的 memo 对每一行都失效
  const onRowDragStart = useCallback(
    (/** @type {DragEvent} */ _e, /** @type {number} */ idx, /** @type {Track} */ track) => {
      if (!activeId) return
      dragListIdRef.current = activeId
      dragIndexRef.current = idx
      dragTrackRef.current = track
    },
    [activeId, dragListIdRef, dragIndexRef, dragTrackRef],
  )
  const onRowRemove = useCallback(
    (/** @type {number} */ idx) => {
      if (activeId) removeTrackFromPlaylist(activeId, idx)
    },
    [activeId, removeTrackFromPlaylist],
  )
  // 同一歌单内拖拽是排序；从搜索结果/队列/别的歌单拖进来是“加入歌单”。
  // 源不是本歌单时，绝不能把源列表下标交给 moveTrackInPlaylist。
  const onRowDrop = useCallback(
    (/** @type {DragEvent} */ e, /** @type {number} */ idx) => {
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
  const toggleOne = useCallback(
    (/** @type {number} */ idx) => {
      const track = active?.tracks?.[idx]
      if (!track) return
      const key = trackKeyOf(track, idx)
      setSelected((cur) => {
        const next = new Set(cur)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
    },
    [active],
  )
  const toggleAll = useCallback(() => {
    const tracks = active?.tracks || []
    setSelected((cur) => {
      // 用“当前每首歌的 key 是否都命中”判断全选，不能拿 Set 大小比曲目数：
      // 重复 key 会被去重，size 永远小于 length，导致无法取消全选。
      const allSelected =
        tracks.length > 0 &&
        tracks.every((/** @type {Track} */ track, /** @type {number} */ i) => cur.has(trackKeyOf(track, i)))
      if (allSelected) return new Set()
      return new Set(
        tracks.map((/** @type {Track} */ track, /** @type {number} */ i) => trackKeyOf(track, i)),
      )
    })
  }, [active])
  const removeSelected = useCallback(async () => {
    if (!activeId || !active?.tracks?.length || selected.size === 0) return
    // 确认前把选中的稳定 key 固定下来；确认框期间列表可能被拖拽/增删。
    const keys = active.tracks
      .map((/** @type {Track} */ track, /** @type {number} */ i) => ({ key: trackKeyOf(track, i), track }))
      .filter((/** @type {{ key: string, track: Track }} */ x) => selected.has(x.key))
      .map((/** @type {{ key: string, track: Track }} */ x) => x.key)
    if (!keys.length) return
    const confirmed = await confirm({
      title: '移除所选歌曲？',
      message: `将从「${active.name}」移除 ${keys.length} 首歌曲，不会删除本地文件。`,
      confirmText: '移除',
      danger: true,
    })
    if (!confirmed) return
    const removed = removeTracksFromPlaylist(activeId, keys)
    setSelected(new Set())
    setSelectMode(false)
    setToast({ text: `已移除 ${removed} 首歌曲` })
  }, [active, activeId, confirm, removeTracksFromPlaylist, selected, setToast])
  useEffect(() => {
    setSelectMode(false)
    setSelected(new Set())
  }, [activeId])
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

  // 封面先缩到 600px、JPEG 0.82，避免一张 10MB 原图把歌单 JSON 撑大。
  /** @param {File} file */
  const readCover = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(new Error('读取图片失败'))
      reader.onload = () => {
        const img = new Image()
        img.onerror = () => reject(new Error('图片格式不支持'))
        img.onload = () => {
          const max = 600
          const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1))
          const canvas = document.createElement('canvas')
          canvas.width = Math.max(1, Math.round(img.width * scale))
          canvas.height = Math.max(1, Math.round(img.height * scale))
          const ctx = canvas.getContext('2d')
          if (!ctx) return reject(new Error('无法处理图片'))
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
          resolve(canvas.toDataURL('image/jpeg', 0.82))
        }
        img.src = String(reader.result || '')
      }
      reader.readAsDataURL(file)
    })

  /** @param {import('react').ChangeEvent<HTMLInputElement>} e */
  const onPickCover = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !active) return
    if (!file.type.startsWith('image/')) {
      setToast({ text: '请选择图片文件' })
      return
    }
    if (file.size > 12 * 1024 * 1024) {
      setToast({ text: '图片过大，请选择 12MB 以内的图片' })
      return
    }
    try {
      const dataUrl = await readCover(file)
      setPlaylistCover(active.id, dataUrl)
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : '设置封面失败' })
    }
  }

  /** @param {import('react').ChangeEvent<HTMLInputElement>} e */
  const onImportFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    // JSON.parse 在渲染进程是同步的：超大文件会直接卡死界面，先按键节流。
    if (file.size > 5 * 1024 * 1024) {
      setToast({ text: '歌单文件超过 5MB，请先精简后再导入' })
      return
    }
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const data = Array.isArray(parsed) ? parsed[0] : parsed
      if (!data || typeof data !== 'object') throw new Error('文件里没有歌单')
      const created = importPlaylist(data)
      if (created) setDetailList({ kind: 'my-playlist', id: created.id })
    } catch (err) {
      setToast({ text: '导入失败：' + (err instanceof Error ? err.message : err) })
    }
  }

  const exportActive = () => {
    if (!active) return
    const payload = {
      version: 1,
      name: active.name,
      cover: active.cover || '',
      exportedAt: new Date().toISOString(),
      tracks: active.tracks,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${String(active.name || '歌单').replace(/[\\/:*?"<>|]/g, '_')}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setToast({ text: `已导出「${active.name}」· ${active.tracks.length} 首` })
  }

  const hiddenInputs = (
    <>
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        className="visually-hidden"
        onChange={onPickCover}
      />
      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="visually-hidden"
        onChange={onImportFile}
      />
    </>
  )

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
          <button type="button" className="soft-btn" onClick={() => importInputRef.current?.click()}>
            导入歌单
          </button>
        </ContentHead>
        {hiddenInputs}
        <div className="discover-area lx-card-grid">
          {others.map((/** @type {Playlist} */ pl) => (
            <EntryCard
              key={pl.id}
              icon="♡"
              title={pl.name}
              sub={`${pl.tracks.length} 首 · 自建`}
              cover={pl.cover || pl.tracks[0]?.image || undefined}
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
          cover={active.cover || undefined}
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
          <button type="button" className="soft-btn" onClick={() => setSelectMode((v) => !v)}>
            {selectMode ? '退出批量' : '批量管理'}
          </button>
          {selectMode ? (
            <>
              <button type="button" className="soft-btn" onClick={toggleAll}>
                {allSelected ? '取消全选' : '全选'}
              </button>
              <button
                type="button"
                className="soft-btn is-danger"
                onClick={removeSelected}
                disabled={selected.size === 0}
              >
                移除所选（{selected.size}）
              </button>
            </>
          ) : null}
          <button type="button" className="soft-btn" onClick={() => coverInputRef.current?.click()}>
            {active.cover ? '更换封面' : '设置封面'}
          </button>
          {active.cover ? (
            <button type="button" className="soft-btn" onClick={() => setPlaylistCover(active.id, '')}>
              移除封面
            </button>
          ) : null}
          <button type="button" className="soft-btn" onClick={exportActive}>
            导出歌单
          </button>
          <button type="button" className="soft-btn" onClick={() => importInputRef.current?.click()}>
            导入歌单
          </button>
          <PlayAllButtons tracks={active.tracks} onPlayAll={playAll} onShuffleAll={shuffleAll} />
        </ContentHead>
        {hiddenInputs}
        {active.tracks.length === 0 ? (
          isDefault ? (
            <Empty icon="♡" text="还没有喜欢的歌" hint="在任意歌曲上右键「加入歌单」→「我的喜欢」" />
          ) : (
            <Empty icon="♡" text="歌单还是空的" hint="在任意歌曲上右键「加入歌单」，或从本地曲库添加" />
          )
        ) : (
          <VirtualTrackList
            tracks={active.tracks}
            renderRow={(
              /** @type {Track} */ track,
              /** @type {number} */ i,
              /** @type {import('../types/models').TrackRowExtra} */ extra,
            ) => (
              <TrackRow
                key={trackUid(track, i)}
                track={track}
                index={i}
                active={!!current && baseKey(current.key) === baseKey(track.key)}
                isPlaying={isPlaying}
                onPlay={onTrackPlay}
                listId={listId}
                selectMode={selectMode}
                selected={selected.has(trackKeyOf(track, i))}
                onToggleSelect={toggleOne}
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
