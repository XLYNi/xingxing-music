import { useCallback, useEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import useScrollEnd from '../hooks/useScrollEnd.js'

/*
 * 长列表窗口化：只渲染视口附近的行。
 * - 小列表走全量渲染，DOM 结构与间距不变；
 * - 超过阈值才启用窗口化，避免改变 100 首以内列表的视觉与拖拽行为；
 * - 用前后占位撑起滚动高度，行仍是 .track-list 的直接子元素，
 *   因此 `:scope > [role="listitem"]` roving 查询与 CSS 相邻行间距都不受影响。
 */
const VIRTUAL_THRESHOLD = 120
const ROW_SIZE = 52 // 48px 行高 + 4px 相邻行间距，与 ui-liquid.css 保持一致

/**
 * @template T
 * @typedef {Object} TrackListProps
 * @property {T[]} tracks
 * @property {string} [className]
 * @property {(track: T, index: number, extra: import('../types/models').TrackRowExtra) => import('react').ReactNode} renderRow
 * @property {{ enabled: boolean, onEnd: (() => void) | null }} [endReach]
 * @property {number | null} [pinIndex] 拖动期间必须常驻挂载的行下标
 * @property {((e: import('react').DragEvent<HTMLDivElement>) => void) | null} [onDropAtEnd]
 */

/**
 * 列表末尾的空白落点：只有指针真的落在最后一行下方才算数。
 * 行与行之间那 4px 间隙也是容器的，按坐标判定能避免"从行缝里松手就莫名追加到队尾"。
 * @param {HTMLElement} root
 * @param {number} y
 */
function belowLastRow(root, y) {
  const rows = root.querySelectorAll(':scope > [role="listitem"]')
  const last = rows[rows.length - 1]
  if (!last) return true
  return y > last.getBoundingClientRect().bottom
}

/**
 * @param {((e: import('react').DragEvent<HTMLDivElement>) => void) | null} onDropAtEnd
 * @returns {Record<string, (e: import('react').DragEvent<HTMLDivElement>) => void>}
 */
function endDropHandlers(onDropAtEnd) {
  if (!onDropAtEnd) return {}
  return {
    onDragOver: (e) => {
      if (!belowLastRow(e.currentTarget, e.clientY)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    },
    onDrop: (e) => {
      if (!belowLastRow(e.currentTarget, e.clientY)) return
      e.preventDefault()
      e.stopPropagation()
      onDropAtEnd(e)
    },
  }
}

/** @template T @param {TrackListProps<T>} props */
function PlainList({ tracks, className, renderRow, endReach, onDropAtEnd = null }) {
  const listRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  useScrollEnd(listRef, {
    enabled: endReach?.enabled === true,
    itemCount: tracks.length,
    onEnd: endReach?.onEnd ?? null,
  })
  return (
    <div
      ref={listRef}
      className={`track-list ${className}`.trim()}
      role="list"
      aria-label="歌曲列表"
      {...endDropHandlers(onDropAtEnd)}
    >
      {tracks.map((track, i) => renderRow(track, i, { setSize: tracks.length }))}
    </div>
  )
}

/** @template T @param {TrackListProps<T>} props */
function VirtualList({ tracks, className, renderRow, endReach, pinIndex = null, onDropAtEnd = null }) {
  const parentRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  useScrollEnd(parentRef, {
    enabled: endReach?.enabled === true,
    itemCount: tracks.length,
    onEnd: endReach?.onEnd ?? null,
  })
  const virtualizer = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_SIZE,
    overscan: 8,
    // 首帧测量前也先铺满一屏，避免大列表切页时闪一下空白再出行。
    initialRect: { width: 0, height: 600 },
  })

  // 行可能只挂载视口附近；键盘走到窗口边缘时，先滚到目标行，等它挂载后再聚焦。
  const navigate = useCallback(
    (/** @type {number | 'start' | 'end'} */ target) => {
      const index = target === 'start' ? 0 : target === 'end' ? tracks.length - 1 : target
      if (index < 0 || index >= tracks.length) return
      virtualizer.scrollToIndex(index, { align: 'center' })
      // 目标行可能还没被虚拟器挂载：多等几帧再放弃，不能只重试两次。
      let tries = 0
      const tryFocus = () => {
        const row = /** @type {HTMLElement | null} */ (
          parentRef.current?.querySelector(`[data-track-index="${index}"]`)
        )
        if (row) {
          row.tabIndex = 0
          row.focus()
          return
        }
        if (tries++ < 12) requestAnimationFrame(tryFocus)
      }
      requestAnimationFrame(tryFocus)
    },
    [tracks.length, virtualizer],
  )

  const items = virtualizer.getVirtualItems()
  // 记录用户当前焦点行：重算窗口时不能把焦点抢回第一行，也不在 render 阶段读 DOM。
  const [focusedIndex, setFocusedIndex] = useState(-1)
  useEffect(() => {
    setFocusedIndex(-1)
  }, [tracks])
  const rovingIndex = focusedIndex
  const firstIndex = items[0]?.index ?? 0
  /*
   * 拖起来的行必须一直挂在 DOM 里：虚拟窗口一切换，源节点就被卸载，浏览器会当场
   * 结束这次原生拖动（光标变禁止符号、自动滚动停、drop 再也不触发）。
   * 因此把被拖的下标补回渲染计划，并按它自己的偏移插回原位，撑开的高度用占位补平。
   */
  const pinAt = typeof pinIndex === 'number' ? pinIndex : -1
  const pinned = Number.isInteger(pinAt) && pinAt >= 0 && pinAt < tracks.length ? pinAt : -1
  const pinnedOutside = pinned >= 0 && !items.some((item) => item.index === pinned)
  const plan = pinnedOutside
    ? [
        ...items,
        (() => {
          const start = virtualizer.getOffsetForIndex(pinned)?.[0] ?? pinned * ROW_SIZE
          return { index: pinned, start, end: start + ROW_SIZE }
        })(),
      ].sort((a, b) => a.start - b.start)
    : items

  /** @type {import('react').ReactNode[]} */
  const rows = []
  let cursor = 0
  for (const item of plan) {
    const gap = item.start - cursor
    if (gap > 0) {
      rows.push(<div key={`gap-${item.index}`} role="presentation" style={{ height: gap }} />)
    }
    rows.push(
      renderRow(tracks[item.index], item.index, {
        tabIndex: item.index === (rovingIndex >= 0 ? rovingIndex : firstIndex) ? 0 : -1,
        onNavigate: navigate,
        onRowFocus: setFocusedIndex,
        rowRef: virtualizer.measureElement,
        setSize: tracks.length,
      }),
    )
    cursor = item.end
  }
  const tail = Math.max(0, virtualizer.getTotalSize() - cursor)

  return (
    <div
      ref={parentRef}
      className={`track-list ${className} virtual-track-list`.trim()}
      role="list"
      aria-label="歌曲列表"
      {...endDropHandlers(onDropAtEnd)}
    >
      {rows}
      {tail > 0 && <div role="presentation" style={{ height: tail }} />}
    </div>
  )
}

/**
 * @template T
 * @param {TrackListProps<T> & {
 *   onReachEnd?: (() => void) | null,
 *   hasMore?: boolean,
 *   loadingMore?: boolean,
 * }} props
 */
export default function VirtualTrackList({
  tracks,
  className = '',
  renderRow,
  onReachEnd = null,
  hasMore = false,
  loadingMore = false,
  pinIndex = null,
  onDropAtEnd = null,
}) {
  // 加载中或没有下一页时关掉触发，滚动监听仍然挂着，只是不回调。
  const endReach = { enabled: hasMore === true && loadingMore !== true, onEnd: onReachEnd }
  return tracks.length > VIRTUAL_THRESHOLD ? (
    <VirtualList
      tracks={tracks}
      className={className}
      renderRow={renderRow}
      endReach={endReach}
      pinIndex={pinIndex}
      onDropAtEnd={onDropAtEnd}
    />
  ) : (
    <PlainList
      tracks={tracks}
      className={className}
      renderRow={renderRow}
      endReach={endReach}
      onDropAtEnd={onDropAtEnd}
    />
  )
}
