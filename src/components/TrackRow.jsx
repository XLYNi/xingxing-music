/* 列表行：App 每秒因播放进度重渲染，行必须 memo 住，否则 hover 会闪。
   （拆分第 3 步：从 App.jsx 搬到独立文件，逻辑与比较器一字未改） */
import { memo } from 'react'
import Icon from '../ui/Icon.jsx'
import { beginDragGhost, hideNativeDragImage } from '../ui/dragGhost.js'
import { fmtTime, onImgError, thumbUrl } from '../lib/trackUtils.js'

const TrackRow = memo(function TrackRow({ track, index, active, isPlaying, onPlay, listId, onRemove, removeLabel, onContextMenu, onDoubleClick, drag, onDragStart, onDragOver, onDrop, onDragEnd, selected, selectMode, onToggleSelect }) {
  return (
    <div
      className={`track-row ${active ? 'active' : ''} ${drag ? 'draggable' : ''} ${selectMode ? 'select-mode' : ''} ${selected ? 'selected' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${selectMode ? (selected ? '取消选择' : '选择') : '播放'} ${track.title || ''}`}
      aria-pressed={selectMode ? !!selected : undefined}
      onKeyDown={(e) => {
        /* 行里还有删除按钮：键盘事件会冒泡过来，只处理行自己收的键 */
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (selectMode) onToggleSelect?.(index)
          else onPlay(listId, index)
        }
      }}
      draggable={!!drag}
      onDragStart={drag ? (e) => {
        if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'copyMove'; hideNativeDragImage(e.dataTransfer) }
        // 自绘预览：平台缩略图已关，改由 drag 事件驱动一张跟手卡片
        // （先建卡片：它会清掉上一次遗留的淡影，之后再加类才留得住）
        beginDragGhost(track, e.clientX, e.clientY)
        // 源行留一个淡影：它被"拿走"了，不是还在原地
        e.currentTarget.classList.add('is-dragging')
        onDragStart?.(e, index, track, listId)
      } : undefined}
      // dragover 只 preventDefault 不够：dragstart 里 effectAllowed='copyMove'，
      // 而 dropEffect 默认是 'none'，两者冲突时 Chromium 判定"拒绝"，松手根本不派发 drop。
      // 侧栏那两处落点一直带着 dropEffect='copy' 才一直能用——行落点缺这一句，队列内排序从来没真正跑通过。
      onDragOver={onDrop ? (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; onDragOver?.(e, index) } : undefined}
      onDrop={onDrop ? (e) => { e.preventDefault(); onDrop(e, index) } : undefined}
      onDragEnd={drag ? (e) => { e.currentTarget.classList.remove('is-dragging'); onDragEnd?.(e) } : undefined}
      onClick={() => selectMode ? onToggleSelect?.(index) : onPlay(listId, index)}
      onDoubleClick={() => { if (!selectMode) onDoubleClick?.(track, index, listId) }}
      onContextMenu={(e) => { e.preventDefault(); onContextMenu?.(e, track, index, listId) }}
    >
      <span className="row-index">
        {/* v2：批量模式把勾选框放到行首（序号位置），符合"从左往右选"的直觉 */}
        {selectMode
          ? <span className={`row-checkbox ${selected ? 'checked' : ''}`} aria-hidden="true">{selected ? <Icon name="check" size={12} strokeWidth={2.2} /> : null}</span>
          : active && isPlaying
            ? <span className="playing-bars"><i/><i/><i/></span>
            : String((index ?? 0) + 1).padStart(2, '0')}
      </span>
      {track.image
        /* decoding=async：队列动辄上百行，同步解码会合成一个 100ms+ 的长任务，切页就卡一下 */
        ? <img className="row-cover" src={thumbUrl(track.image, 96)} alt="" loading="lazy" decoding="async" draggable={false} onError={onImgError} />
        : <span className="row-cover row-cover-ph"><Icon name="music" size={18} /></span>}
      <span className="row-meta">
        <span className="row-title">{track.title}</span>
        <span className="row-artist">
          {track.source !== 'local' && <span className={`src-tag ${track.source}`}>{track.source === 'lx' ? (track.platform ? '落雪·' + track.platform.toUpperCase() : '落雪') : track.source === 'netease' ? '网易云' : track.source === 'qishui' ? '汽水' : 'QQ'}</span>}
          {track.artist}
        </span>
      </span>
      {/* N-P2-01：时长列恒在，无值显示 --:--，避免行尾播放/删除键随有无时长左右横跳 */}
      <span className="row-duration">{track.duration ? fmtTime(track.duration) : '--:--'}</span>
      {/* N16-03：批量管理模式的勾选框已移到行首，行尾不再出现误导性的 ▶ */}
      {selectMode
        ? <span className="row-slot-empty" aria-hidden="true" />
        : onRemove
          ? <button className="row-remove" title={removeLabel || '从队列移除'} aria-label={removeLabel || '从队列移除'} onClick={(e) => { e.stopPropagation(); onRemove(index) }}><Icon name="x" size={14} /></button>
          /* N16-15：正在播放那一行显示暂停图标，与播放条保持一致 */
          : <span className="row-play">{active && isPlaying ? <Icon name="pause" size={15} /> : <Icon name="play" size={15} />}</span>}
    </div>
  )
}, (prev, next) => {
  // P2-02：App 因 currentTime 每秒重渲染，renderContent 会重建 track 对象数组。
  // 按渲染实际用到的字段比较，字段不变就跳过——即使 track 是新对象也不重绘，
  // 从根本上消除"进度走动时整列表反复重建"的性能浪费与潜在 hover 抖动。
  const a = prev.track, b = next.track
  return prev.index === next.index
    && prev.active === next.active
    && prev.isPlaying === next.isPlaying
    && prev.listId === next.listId
    && prev.onPlay === next.onPlay
    && prev.onRemove === next.onRemove
    && prev.removeLabel === next.removeLabel
    && prev.drag === next.drag
    && prev.onDragStart === next.onDragStart
    && prev.onDragOver === next.onDragOver
    && prev.onDrop === next.onDrop
    && prev.onDragEnd === next.onDragEnd
    && prev.selected === next.selected
    && prev.selectMode === next.selectMode
    && prev.onToggleSelect === next.onToggleSelect
    && prev.onContextMenu === next.onContextMenu
    && prev.onDoubleClick === next.onDoubleClick
    && a?.key === b?.key && a?.title === b?.title && a?.artist === b?.artist
    && a?.image === b?.image && a?.source === b?.source && a?.platform === b?.platform
    && a?.duration === b?.duration
})

export default TrackRow
