import { useMemo, useState } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import Icon from '../ui/Icon.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import TrackRow from '../components/TrackRow.jsx'
import VirtualTrackList from '../components/VirtualTrackList.jsx'
import { baseKey, trackUid } from '../lib/trackUtils.js'
import { usePlayerState, usePlayerActions, useLibrary } from '../ui/AppContexts.jsx'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').TrackRowExtra} TrackRowExtra */

export default function LibraryPage() {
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
  const { localLibrary, dedupeLibrary, importTracks, removeFromLibrary } = useLibrary()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('default')
  const [groupBy, setGroupBy] = useState('none')
  const [focus, setFocus] = useState(/** @type {{ type: string, name: string } | null} */ (null))
  const tracks = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = q
      ? localLibrary.filter((/** @type {Track} */ t) =>
          `${t.title || ''} ${t.artist || ''} ${t.album || ''}`.toLowerCase().includes(q),
        )
      : localLibrary
    if (sort === 'default') return filtered
    const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })
    const pick = sort === 'title' ? 'title' : sort === 'album' ? 'album' : 'artist'
    return [...filtered].sort(
      (a, b) =>
        collator.compare(String(a[pick] || ''), String(b[pick] || '')) ||
        collator.compare(String(a.title || ''), String(b.title || '')),
    )
  }, [localLibrary, query, sort])
  const groups = useMemo(() => {
    if (groupBy === 'none') return []
    const key = groupBy === 'artist' ? 'artist' : 'album'
    const buckets = new Map(/** @type {[string, Track[]][]} */ ([]))
    for (const track of tracks) {
      const name = String(track[key] || '').trim() || (key === 'artist' ? '未知歌手' : '未知专辑')
      if (!buckets.has(name)) buckets.set(name, [])
      buckets.get(name)?.push(track)
    }
    return [...buckets.entries()].map(([name, items]) => ({ name, tracks: items }))
  }, [tracks, groupBy])
  const focusTracks = useMemo(() => {
    if (!focus) return []
    const key = focus.type === 'artist' ? 'artist' : 'album'
    return tracks.filter(
      (/** @type {Track} */ track) =>
        (String(track[key] || '').trim() || (key === 'artist' ? '未知歌手' : '未知专辑')) === focus.name,
    )
  }, [tracks, focus])
  const renderRow = (
    /** @type {Track} */ track,
    /** @type {number} */ i,
    /** @type {TrackRowExtra} */ extra,
  ) => (
    <TrackRow
      key={trackUid(track, i)}
      track={track}
      index={i}
      active={!!current && baseKey(current.key) === baseKey(track.key)}
      isPlaying={isPlaying}
      onPlay={onTrackPlay}
      listId="local"
      onRemove={() => removeFromLibrary(track.key)}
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
  )
  // 曲库以持久化的 localLibrary 为准（重启仍在），不再依赖内存队列
  if (focus) {
    return (
      <>
        <ContentHead
          title={focus.name}
          sub={`${focusTracks.length} 首 · 本地${focus.type === 'artist' ? '歌手' : '专辑'}`}
        >
          <button type="button" className="soft-btn" onClick={() => setFocus(null)}>
            ← 返回曲库
          </button>
          <PlayAllButtons tracks={focusTracks} onPlayAll={playAll} onShuffleAll={shuffleAll} />
        </ContentHead>
        {focusTracks.length === 0 ? (
          <Empty icon="⌕" text="没有匹配的曲目" hint="返回曲库换个关键词" />
        ) : (
          <VirtualTrackList tracks={focusTracks} renderRow={renderRow} />
        )}
      </>
    )
  }
  return (
    <>
      <ContentHead
        title="本地曲库"
        sub={
          query.trim() || sort !== 'default'
            ? `${tracks.length} / ${localLibrary.length} 首 · 已筛选`
            : `${localLibrary.length} 首本地音乐`
        }
      >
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
        <PlayAllButtons tracks={tracks} onPlayAll={playAll} onShuffleAll={shuffleAll} />
      </ContentHead>
      {localLibrary.length > 0 && (
        <div className="filter-row library-filter">
          <span>筛选</span>
          <input
            type="search"
            className="library-filter-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索标题、歌手或专辑"
            aria-label="搜索本地曲库"
          />
          <select
            className="set-select"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="本地曲库排序"
          >
            <option value="default">默认顺序</option>
            <option value="title">按标题</option>
            <option value="artist">按歌手</option>
            <option value="album">按专辑</option>
          </select>
          <select
            className="set-select"
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value)}
            aria-label="本地曲库分组"
          >
            <option value="none">不分组</option>
            <option value="artist">按歌手分组</option>
            <option value="album">按专辑分组</option>
          </select>
        </div>
      )}
      {localLibrary.length === 0 ? (
        <Empty icon="♫" text="还没有本地音乐" hint="点上方按钮导入，或用顶部搜索在线听歌" />
      ) : tracks.length === 0 ? (
        <Empty icon="⌕" text="没有匹配的本地音乐" hint="换个关键词，或清空筛选条件" />
      ) : groupBy !== 'none' ? (
        <div className="library-groups">
          {groups.map((group) => (
            <section className="library-group" key={group.name}>
              <div className="library-group-head">
                <button
                  type="button"
                  className="library-group-name"
                  onClick={() => setFocus({ type: groupBy, name: group.name })}
                  title={`打开${groupBy === 'artist' ? '歌手' : '专辑'}详情`}
                >
                  {group.name}
                </button>
                <span className="library-group-count">{group.tracks.length} 首</span>
                <button type="button" className="soft-btn" onClick={() => playAll(group.tracks)}>
                  播放本组
                </button>
                <button
                  type="button"
                  className="soft-btn"
                  onClick={() => setFocus({ type: groupBy, name: group.name })}
                >
                  查看全部
                </button>
              </div>
              <div className="library-group-tracks">
                {group.tracks
                  .slice(0, 6)
                  .map((/** @type {Track} */ track, /** @type {number} */ i) => renderRow(track, i, {}))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <VirtualTrackList tracks={tracks} renderRow={renderRow} />
      )}
    </>
  )
}
