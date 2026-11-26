// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）
// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量
import { useEffect } from 'react'
import { ContentHead, Empty, EntryCard } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import TrackRow from '../components/TrackRow.jsx'
import { trackUid } from '../lib/trackUtils.js'
export default function PlaylistPage(p) {
  const { contextListsRef, current, deletePlaylist, detailList, dragIndexRef, dragListIdRef, dragTrackRef, isPlaying, myPlaylists, onDragEndStable, onDropPlaylist, onTrackContext, onTrackDouble, onTrackPlay, playAll, removeTrackFromPlaylist, setDetailList, setPlaylistDialog, setPlaylistName, shuffleAll } = p
      const detail = detailList?.kind === 'my-playlist' ? myPlaylists.find((p) => p.id === detailList.id) : null
      const listId = detail ? 'myplaylist-' + detail.id : ''
      // 登记歌单列表：必须放在条件 return 之前（hook 不能进分支），
      // 且写在 effect 里，不在 render 体里改共享 ref。
      useEffect(() => {
        if (listId && detail) contextListsRef.current[listId] = detail.tracks
      }, [listId, detail, contextListsRef])
      if (detail) {
        return (
          <>
            <ContentHead title={detail.name} sub={`共 ${detail.tracks.length} 首 · 自建歌单`}>
              <button className="soft-btn" onClick={() => setDetailList(null)}><Icon name="chevronLeft" size={14} />返回歌单</button>
              <button className="soft-btn" onClick={() => { setPlaylistDialog({ mode: 'rename', id: detail.id }); setPlaylistName(detail.name) }}>✎ 改名</button>
              <button className="soft-btn" onClick={() => {
                if (window.confirm(`确定删除歌单「${detail.name}」？此操作不可撤销。`)) { deletePlaylist(detail.id); setDetailList(null) }
              }}>🗑 删除</button>
              <PlayAllButtons tracks={detail.tracks} onPlayAll={playAll} onShuffleAll={shuffleAll} />
            </ContentHead>
            {detail.tracks.length === 0
              ? <Empty icon="♡" text="歌单还是空的" hint="在任意歌曲上右键「加入歌单」，或从本地曲库添加" />
              : <div className="track-list">{detail.tracks.map((track, i) =>
                  <TrackRow key={trackUid(track)} track={track} index={i} active={current?.key === track.key}
                    isPlaying={isPlaying} onPlay={onTrackPlay} listId={listId}
                    onRemove={(idx) => removeTrackFromPlaylist(detail.id, idx)} removeLabel="从歌单移除"
                    drag
                    onDragStart={(_e, idx, track) => { dragListIdRef.current = detail.id; dragIndexRef.current = idx; dragTrackRef.current = track }}
                    onDrop={onDropPlaylist}
                    onDragEnd={onDragEndStable}
                    onContextMenu={onTrackContext} onDoubleClick={onTrackDouble} />
                )}</div>}
          </>
        )
      }
      return (
        <>
          <ContentHead title="我的歌单" sub={`${myPlaylists.length} 个自建歌单 · 本地保存`}>
            {/* 空态里已有主按钮，这里不再重复一个"新建歌单" */}
            {myPlaylists.length > 0 && <button className="soft-btn" onClick={() => { setPlaylistDialog({ mode: 'create' }); setPlaylistName('') }}><Icon name="plus" size={14} />新建歌单</button>}
          </ContentHead>
          {myPlaylists.length === 0
            ? <Empty icon="♡" text="还没有自建歌单" hint="创建后可在歌曲右键菜单里加入"
                action={<button className="soft-btn primary" onClick={() => { setPlaylistDialog({ mode: 'create' }); setPlaylistName('') }}><Icon name="plus" size={14} />新建歌单</button>} />
            : <div className="discover-area lx-card-grid">{myPlaylists.map((p) => (
                <EntryCard key={p.id} icon="♡" title={p.name}
                  sub={`${p.tracks.length} 首 · 自建`} cover={p.tracks[0]?.image}
                  badge={{ text: `${p.tracks.length} 首`, tone: 'badge-hot' }}
                  onOpen={() => setDetailList({ kind: 'my-playlist', id: p.id })} />
              ))}<div className="entry-card" role="button" tabIndex={0}
                  onClick={() => { setPlaylistDialog({ mode: 'create' }); setPlaylistName('') }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPlaylistDialog({ mode: 'create' }); setPlaylistName('') }
                  }}>
                  <div className="entry-cover"><span className="entry-cover-icon"><Icon name="plus" size={24} /></span></div>
                  <div className="entry-meta"><h3>新建歌单</h3><span>创建一份自己的歌单</span></div>
                </div></div>}
        </>
      )
}
