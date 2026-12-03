/*
 * 列表行。App 会因播放进度每秒重渲染，行必须 memo，否则 hover 状态会闪。
 * 比较器只关心渲染实际用到的字段。
 */
/* eslint-disable jsx-a11y/role-supports-aria-props -- listitem 规范无 aria-selected，但多选态需要读屏可见 */
import { memo } from 'react'
import Icon from '../ui/Icon.jsx'
import { beginDragGhost, hideNativeDragImage } from '../ui/dragGhost.js'
import { useTrackLike } from '../ui/LikedContext.jsx'
import { fmtTime, onImgError, thumbUrl } from '../lib/trackUtils.js'

/** @typedef {import('../types/models').Track} RowTrack */

/**
 * @typedef {Object} TrackRowProps
 * @property {RowTrack} track
 * @property {number} index
 * @property {boolean} [active]
 * @property {boolean} [isPlaying]
 * @property {(listId: string, index: number) => void} onPlay
 * @property {string} listId
 * @property {(index: number) => void} [onRemove]
 * @property {string} [removeLabel]
 * @property {(e: import('react').MouseEvent<Element>, track: RowTrack, index: number, listId: string) => void} [onContextMenu]
 * @property {(track: RowTrack, index: number, listId: string) => void} [onDoubleClick]
 * @property {boolean} [drag]
 * @property {(e: import('react').DragEvent<Element>, index: number, track: RowTrack, listId: string) => void} [onDragStart]
 * @property {(e: import('react').DragEvent<Element>, index: number) => void} [onDragOver]
 * @property {(e: import('react').DragEvent<Element>, index: number) => void} [onDrop]
 * @property {(e: import('react').DragEvent<Element>) => void} [onDragEnd]
 * @property {boolean} [selected]
 * @property {boolean} [selectMode]
 * @property {(index: number) => void} [onToggleSelect]
 * @property {number} [tabIndex]
 * @property {(to: number | 'start' | 'end') => void} [onNavigate]
 * @property {import('react').Ref<HTMLDivElement>} [rowRef]
 * @property {number} [setSize]
 * @property {(index: number) => void} [onRowFocus]
 */

const TrackRow = memo(
  /** @param {TrackRowProps} props */
  function TrackRow({
    track,
    index,
    active,
    isPlaying,
    onPlay,
    listId,
    onRemove,
    removeLabel,
    onContextMenu,
    onDoubleClick,
    drag,
    onDragStart,
    onDragOver,
    onDrop,
    onDragEnd,
    selected,
    selectMode,
    onToggleSelect,
    tabIndex,
    onNavigate,
    rowRef,
    setSize,
    onRowFocus,
  }) {
    const { liked, toggle: toggleLike } = useTrackLike(track)
    return (
      // 行本身是复合控件：内部有真 <button type="button">（删除），所以不能声明 role=button
      // 用 group + roving tabindex 提供键盘入口，交互规则由下方显式按键处理。
      // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
      <div
        className={`track-row ${active ? 'active' : ''} ${drag ? 'draggable' : ''} ${selectMode ? 'select-mode' : ''} ${selected ? 'selected' : ''}`}
        /*
         * 行里已有原生 <button type="button">（移除）：外层不能再声明 role="button"，否则构成嵌套按钮。role=group + tabIndex 保留整行的键盘可达性，
         * Enter/Space 逻辑不变。
         */
        role="listitem"
        ref={rowRef}
        data-track-index={index}
        data-index={index}
        aria-posinset={index + 1}
        aria-setsize={setSize || -1}
        /* roving tabindex：整页几百行时每行都 tabIndex=0 会让 Tab 键陷在列表里。列表只有首行进入 Tab 序列，方向键在行间移动并把焦点行的 tabIndex 置 0。 */
        tabIndex={tabIndex != null ? tabIndex : index === 0 ? 0 : -1}
        aria-label={`${selectMode ? (selected ? '已选择，取消选择' : '未选择，选择') : '播放'} ${track.title || ''}`}
        aria-current={active ? 'true' : undefined}
        aria-selected={selectMode ? !!selected : undefined}
        onFocus={(e) => {
          const row = e.currentTarget
          // 只在真正的列表容器里做 roving，避免把 Empty / loading 之类兄弟节点当成行
          const list = row.closest('.track-list') || row.parentElement
          if (list) {
            for (const el of list.querySelectorAll(':scope > [role="listitem"][tabindex]')) {
              if (el !== row && el instanceof HTMLElement) el.tabIndex = -1
            }
          }
          row.tabIndex = 0
          onRowFocus?.(index)
        }}
        onKeyDown={(e) => {
          /* 行里还有删除按钮：键盘事件会冒泡过来，只处理行自己收的键 */
          if (e.target !== e.currentTarget) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault()
            // 虚拟列表里 Home/End 必须跳到真正的首尾，而不是当前窗口的首尾
            if (onNavigate && (e.key === 'Home' || e.key === 'End')) {
              onNavigate(e.key === 'Home' ? 'start' : 'end')
              return
            }
            const list = e.currentTarget.closest('.track-list') || e.currentTarget.parentElement
            const rows = list ? [...list.querySelectorAll(':scope > [role="listitem"][tabindex]')] : []
            if (!rows.length) {
              if (onNavigate) onNavigate(index + (e.key === 'ArrowUp' ? -1 : 1))
              return
            }
            let at = rows.indexOf(e.currentTarget)
            if (at < 0) at = 0
            // 焦点走到已挂载窗口的边缘时，交给虚拟列表滚到下一行
            if (onNavigate && e.key === 'ArrowUp' && at === 0) {
              onNavigate(index - 1)
              return
            }
            if (onNavigate && e.key === 'ArrowDown' && at === rows.length - 1) {
              onNavigate(index + 1)
              return
            }
            if (e.key === 'ArrowDown') at += 1
            else if (e.key === 'ArrowUp') at -= 1
            else if (e.key === 'Home') at = 0
            else at = rows.length - 1
            at = Math.max(0, Math.min(rows.length - 1, at))
            const targetRow = rows[at]
            if (targetRow instanceof HTMLElement) targetRow.focus()
            return
          }
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            if (selectMode) onToggleSelect?.(index)
            else onPlay(listId, index)
          }
        }}
        draggable={!!drag}
        onDragStart={
          drag
            ? (e) => {
                if (e.dataTransfer) {
                  e.dataTransfer.effectAllowed = 'copyMove'
                  hideNativeDragImage(e.dataTransfer)
                }
                // 自绘预览：平台缩略图已关，改由 drag 事件驱动一张跟手卡片
                // （先建卡片：它会清掉上一次遗留的淡影，之后再加类才留得住）
                beginDragGhost(track, e.clientX, e.clientY)
                // 源行留一个淡影：它被"拿走"了，不是还在原地
                e.currentTarget.classList.add('is-dragging')
                onDragStart?.(e, index, track, listId)
              }
            : undefined
        }
        // dragover 只 preventDefault 不够：dragstart 里 effectAllowed='copyMove'，而 dropEffect 默认是 'none'，两者冲突时 Chromium
        // 判定"拒绝"，松手根本不派发 drop。
        // 侧栏那两处落点一直带着 dropEffect='copy' 才一直能用——行落点缺这一句，队列内排序从来没真正跑通过。
        onDragOver={
          onDrop
            ? (e) => {
                e.preventDefault()
                if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
                onDragOver?.(e, index)
              }
            : undefined
        }
        onDrop={
          onDrop
            ? (e) => {
                e.preventDefault()
                onDrop(e, index)
              }
            : undefined
        }
        onDragEnd={
          drag
            ? (e) => {
                e.currentTarget.classList.remove('is-dragging')
                onDragEnd?.(e)
              }
            : undefined
        }
        onClick={(e) => {
          // 双击的第二次 click 不再触发播放/选择，避免"双击一次播两次"
          if (e.detail > 1) return
          if (selectMode) onToggleSelect?.(index)
          else onPlay(listId, index)
        }}
        onDoubleClick={(e) => {
          if (selectMode) return
          // 删除按钮上的双击不得冒泡成"打开播放页"
          if (e.target instanceof Element && e.target.closest('button')) return
          onDoubleClick?.(track, index, listId)
        }}
        onContextMenu={(e) => {
          // 右键落在行内按钮上时保留按钮自己的菜单语义，不打开曲目菜单
          if (e.target instanceof Element && e.target.closest('button')) return
          e.preventDefault()
          onContextMenu?.(e, track, index, listId)
        }}
      >
        <span className="row-index">
          {/* 批量模式把勾选框放到行首（序号位置），符合从左往右选择的直觉。 */}
          {selectMode ? (
            <span className={`row-checkbox ${selected ? 'checked' : ''}`} aria-hidden="true">
              {selected ? <Icon name="check" size={12} strokeWidth={2.2} /> : null}
            </span>
          ) : active && isPlaying ? (
            <span className="playing-bars">
              <i />
              <i />
              <i />
            </span>
          ) : (
            String((index ?? 0) + 1).padStart(2, '0')
          )}
        </span>
        {track.image ? (
          /* decoding=async：队列动辄上百行，同步解码会合成一个 100ms+ 的长任务，切页就卡一下 */
          <img
            className="row-cover"
            src={thumbUrl(track.image, 96)}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={onImgError}
          />
        ) : (
          <span className="row-cover row-cover-ph">
            <Icon name="music" size={18} />
          </span>
        )}
        <span className="row-meta">
          <span className="row-title">{track.title}</span>
          <span className="row-artist">
            {track.source !== 'local' && (
              <span className={`src-tag ${track.source}`}>
                {track.source === 'lx'
                  ? track.platform
                    ? '落雪·' + track.platform.toUpperCase()
                    : '落雪'
                  : track.source === 'netease'
                    ? '网易云'
                    : track.source === 'qishui'
                      ? '汽水'
                      : 'QQ'}
              </span>
            )}
            {track.artist}
          </span>
        </span>
        {/* 红心只收藏到固定的「我的喜欢」，和执行播放/选择是两条独立路径 */}
        <button
          className={`row-like ${liked ? 'is-liked' : ''} ${selectMode ? 'is-hidden' : ''}`}
          type="button"
          title={liked ? '取消喜欢' : '喜欢'}
          aria-label={liked ? `取消喜欢 ${track.title || ''}` : `喜欢 ${track.title || ''}`}
          aria-pressed={liked}
          onClick={(e) => {
            e.stopPropagation()
            if (e.detail > 1) return
            toggleLike(e)
          }}
          onDoubleClick={(e) => {
            e.stopPropagation()
            e.preventDefault()
          }}
        >
          <Icon name="heart" size={15} filled={liked} />
        </button>
        {/* 时长列恒在，无值显示 --:--，避免行尾播放/删除键随有无时长左右横跳 */}
        <span className="row-duration">{track.duration ? fmtTime(track.duration) : '--:--'}</span>
        {/* 批量管理模式的勾选框已移到行首，行尾不再出现误导性的 ▶ */}
        {selectMode ? (
          <span className="row-slot-empty" aria-hidden="true" />
        ) : onRemove ? (
          <button
            type="button"
            className="row-remove"
            title={removeLabel || '从队列移除'}
            aria-label={removeLabel || '从队列移除'}
            onClick={(e) => {
              e.stopPropagation()
              if (e.detail > 1) return
              onRemove(index)
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              e.preventDefault()
            }}
          >
            <Icon name="x" size={14} />
          </button>
        ) : (
          /* 正在播放的行显示暂停图标，与播放条状态保持一致。 */
          <span className="row-play">
            {active && isPlaying ? <Icon name="pause" size={15} /> : <Icon name="play" size={15} />}
          </span>
        )}
      </div>
    )
  },
  /**
   * @param {TrackRowProps} prev
   * @param {TrackRowProps} next
   */
  (prev, next) => {
    // App 因 currentTime 每秒重渲染，renderContent 会重建 track 对象数组。
    // 按渲染实际用到的字段比较，字段不变就跳过——即使 track 是新对象也不重绘，从根本上消除"进度走动时整列表反复重建"的性能浪费与潜在 hover 抖动。
    const a = prev.track,
      b = next.track
    return (
      prev.index === next.index &&
      prev.active === next.active &&
      prev.isPlaying === next.isPlaying &&
      prev.listId === next.listId &&
      prev.onPlay === next.onPlay &&
      prev.onRemove === next.onRemove &&
      prev.removeLabel === next.removeLabel &&
      prev.drag === next.drag &&
      prev.onDragStart === next.onDragStart &&
      prev.onDragOver === next.onDragOver &&
      prev.onDrop === next.onDrop &&
      prev.onDragEnd === next.onDragEnd &&
      prev.selected === next.selected &&
      prev.selectMode === next.selectMode &&
      prev.onToggleSelect === next.onToggleSelect &&
      prev.onContextMenu === next.onContextMenu &&
      prev.onDoubleClick === next.onDoubleClick &&
      prev.tabIndex === next.tabIndex &&
      prev.onNavigate === next.onNavigate &&
      a?.key === b?.key &&
      a?.title === b?.title &&
      a?.artist === b?.artist &&
      a?.mid === b?.mid &&
      a?.path === b?.path &&
      a?.id === b?.id &&
      a?.image === b?.image &&
      a?.source === b?.source &&
      a?.platform === b?.platform &&
      a?.duration === b?.duration
    )
  },
)

export default TrackRow
