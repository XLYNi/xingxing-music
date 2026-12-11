/**
 * 歌曲右键菜单
 *
 * 只负责菜单的渲染、焦点循环和“点完即关”；具体播放、入队、下载等动作由 App
 * 通过回调注入。菜单位置由 App 在渲染后测量并夹回视口。
 */
import Icon from '../ui/Icon.jsx'
import ModalMask from './ModalMask.jsx'

/** @typedef {import('../types/models').Track} MenuTrack */
/** @typedef {{ track: MenuTrack, x: number, y: number, index: number, listId: string }} MenuState */

/** @param {MenuTrack} track */
function trackKey(track) {
  return track?.key || track?.mid || track?.title || ''
}

/**
 * @typedef {Object} TrackContextMenuArgs
 * @property {MenuState | null} menu
 * @property {import('react').RefObject<HTMLDivElement | null>} menuRef
 * @property {() => void} onClose
 * @property {(menu: MenuState) => void} onPlayNow
 * @property {(track: MenuTrack) => void} onPlayNext
 * @property {(track: MenuTrack) => void} onEnqueue
 * @property {(track: MenuTrack) => void} onAddToPlaylist
 * @property {(menu: MenuState) => void} onShowDetails
 * @property {(track: MenuTrack) => void} onDownload
 * @property {(menu: MenuState) => void} onRemoveFromQueue
 * @property {(menu: MenuState, dir: 'up' | 'down' | 'top') => void} onMoveInQueue
 * @property {Set<string>} downloading
 * @property {Map<string, number>} downloadProgress
 */

/** @param {TrackContextMenuArgs} props */
export default function TrackContextMenu({
  menu,
  menuRef,
  onClose,
  onPlayNow,
  onPlayNext,
  onEnqueue,
  onAddToPlaylist,
  onShowDetails,
  onDownload,
  onRemoveFromQueue,
  onMoveInQueue,
  downloading,
  downloadProgress,
}) {
  if (!menu) return null
  const key = trackKey(menu.track)
  const isDownloading = downloading.has(key)
  const progress = downloadProgress.get(key)

  /** @param {() => void} action */
  const run = (action) => () => {
    action()
    onClose()
  }

  return (
    <>
      <ModalMask
        className="ctx-mask"
        onClose={onClose}
        onContextMenu={(e) => {
          e.preventDefault()
          onClose()
        }}
      />
      <div
        className="ctx-menu"
        role="menu"
        aria-label="歌曲操作"
        tabIndex={-1}
        ref={menuRef}
        style={{ left: menu.x, top: menu.y }}
        onClick={onClose}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
            return
          }
          const items = /** @type {HTMLElement[]} */ ([
            ...e.currentTarget.querySelectorAll('[role="menuitem"]:not([disabled])'),
          ])
          if (!items.length) return
          const at =
            document.activeElement instanceof HTMLElement ? items.indexOf(document.activeElement) : -1
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault()
            let next = at
            if (e.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % items.length
            else if (e.key === 'ArrowUp') next = at <= 0 ? items.length - 1 : at - 1
            else if (e.key === 'Home') next = 0
            else next = items.length - 1
            items[next]?.focus?.()
          }
        }}
      >
        <button type="button" role="menuitem" onClick={run(() => onPlayNow(menu))}>
          <Icon name="play" size={14} />
          立即播放
        </button>
        <button type="button" role="menuitem" onClick={run(() => onPlayNext(menu.track))}>
          <Icon name="next" size={14} />
          下一首播放
        </button>
        <button type="button" role="menuitem" onClick={run(() => onEnqueue(menu.track))}>
          <Icon name="plus" size={14} />
          加入队尾
        </button>
        <button type="button" role="menuitem" onClick={run(() => onAddToPlaylist(menu.track))}>
          <Icon name="heart" size={14} />
          加入歌单
        </button>
        <button type="button" role="menuitem" onClick={run(() => onShowDetails(menu))}>
          <Icon name="info" size={14} />
          查看歌曲详情
        </button>
        {menu.track?.source !== 'local' && (
          <button
            type="button"
            role="menuitem"
            disabled={isDownloading}
            onClick={run(() => onDownload(menu.track))}
          >
            <Icon name="download" size={14} />
            {isDownloading ? ((progress ?? 0) > 0 ? `下载中 ${progress}%` : '下载中…') : '下载到本地'}
          </button>
        )}
        {/*
         * 队列排序的键盘/菜单替代路径：不拖也能排。
         * 首项禁用上移与置顶，末项的"下移"由 moveTrackInQueue 自己判越界后无操作。
         */}
        {menu.listId === 'queue' && (
          <>
            <button
              type="button"
              role="menuitem"
              disabled={menu.index <= 0}
              onClick={run(() => onMoveInQueue(menu, 'up'))}
            >
              <Icon name="arrowUp" size={14} />
              上移一位
            </button>
            <button type="button" role="menuitem" onClick={run(() => onMoveInQueue(menu, 'down'))}>
              <Icon name="arrowDown" size={14} />
              下移一位
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={menu.index <= 0}
              onClick={run(() => onMoveInQueue(menu, 'top'))}
            >
              <Icon name="arrowUp" size={14} />
              移到队首
            </button>
          </>
        )}
        {menu.listId === 'queue' && (
          <button
            type="button"
            role="menuitem"
            className="danger"
            onClick={run(() => onRemoveFromQueue(menu))}
          >
            <Icon name="trash" size={14} />
            从队列移除
          </button>
        )}
      </div>
    </>
  )
}
