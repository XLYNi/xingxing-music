import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from '../ui/Icon.jsx'
import { formatFileSize } from '../lib/audioQuality.ts'

/*
 * 播放条的音质菜单。PlayerBar 根节点 overflow:hidden，菜单必须 portal 到 body，否则会在条顶被裁掉。定位以触发按钮为锚，菜单底边贴在按钮上方 8px。sizes
 * 是主进程查回来的每档实际文件体积（字节），sizesLoading 期间显示省略号。
 */
/** @typedef {{ value: string, label: string }} QualityItem */
/** @typedef {{ bytes?: number }} QualitySize */
/**
 * @typedef {Object} QualityMenuProps
 * @property {import('react').RefObject<HTMLElement | null>} anchorRef
 * @property {boolean} open
 * @property {string} sourceName
 * @property {readonly QualityItem[]} items
 * @property {string} value
 * @property {Record<string, QualitySize> | null} [sizes]
 * @property {boolean} [sizesLoading]
 * @property {(value: string) => void} onSelect
 * @property {() => void} onClose
 */

/** @param {QualityMenuProps} props */
export default function QualityMenu({
  anchorRef,
  open,
  sourceName,
  items,
  value,
  sizes,
  sizesLoading,
  onSelect,
  onClose,
}) {
  const menuRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const [pos, setPos] = useState(
    /** @type {{ left: number, bottom: number, width: number, maxHeight: number } | null} */ (null),
  )

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) {
      setPos(null)
      return
    }
    const r = anchorRef.current.getBoundingClientRect()
    // 菜单是独立的功能玻璃，不能压到播放条那块玻璃上：以整条顶边为界，而不是只以按钮顶边为界，否则菜单底部会盖进播放条 16px。
    const bar = anchorRef.current.closest?.('.playerbar')
    const barTop = bar ? bar.getBoundingClientRect().top : r.top
    // 多了右侧体积列，184 会把"高品质 + 12.3 MB"挤到换行；196 刚好留出气口。
    const width = 196
    // 菜单只向上展开，必须按播放条顶边夹出可用高度；否则长菜单会顶出视口。
    const maxHeight = Math.max(96, Math.round(barTop - 24))
    setPos({
      left: Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8)),
      bottom: window.innerHeight - barTop + 8,
      width,
      maxHeight,
    })
  }, [open, anchorRef])

  useEffect(() => {
    if (!open) return
    /** @param {PointerEvent} e */
    const onPointerDown = (e) => {
      const target = e.target instanceof Node ? e.target : null
      if (target && (menuRef.current?.contains(target) || anchorRef.current?.contains(target))) return
      onClose()
    }
    /** @param {KeyboardEvent} e */
    const onKeyDown = (e) => {
      // 菜单打开时是浮层，Space/方向键/m 不能再穿透到播放器快捷键。
      // capture 阶段 stopPropagation 即可拦住 App 的 window 监听，不影响菜单自身导航。
      if (
        e.code === 'Space' ||
        e.key === 'm' ||
        e.key === 'M' ||
        e.code === 'ArrowRight' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown'
      ) {
        e.stopPropagation()
        if (e.code === 'Space') e.preventDefault()
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        // 菜单只关自己，不能让 Esc 继续关掉下层舞台/设置。
        e.stopPropagation()
        onClose()
        anchorRef.current?.focus?.()
        return
      }
      const active = /** @type {HTMLElement | null} */ (document.activeElement)
      const items = /** @type {HTMLElement[]} */ ([
        ...(menuRef.current?.querySelectorAll('[role="menuitemradio"]') || []),
      ])
      // Tab 在菜单内循环，不能跑出浮层落到背后的播放条上。
      if (e.key === 'Tab' && items.length) {
        e.preventDefault()
        const at = items.indexOf(/** @type {HTMLElement} */ (active))
        const dir = e.shiftKey ? -1 : 1
        items[(at < 0 ? 0 : at + dir + items.length) % items.length]?.focus?.()
        return
      }
      // role=menu/menuitemradio 必须能用方向键走，不能只有 Tab 与 Escape。
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
      const edge = e.key === 'Home' ? 'first' : e.key === 'End' ? 'last' : ''
      if (!step && !edge) return
      e.preventDefault()
      const at = items.indexOf(/** @type {HTMLElement} */ (active))
      const next =
        edge === 'first'
          ? items[0]
          : edge === 'last'
            ? items[items.length - 1]
            : items[(at < 0 ? 0 : at + step + items.length) % items.length]
      next?.focus?.()
    }
    const onResize = () => onClose()
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResize)
    const focusTimer = setTimeout(() => {
      const selected = /** @type {HTMLElement | null} */ (
        menuRef.current?.querySelector('[aria-checked="true"]')
      )
      ;(selected || menuRef.current)?.focus?.()
    }, 0)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResize)
      clearTimeout(focusTimer)
    }
  }, [open, anchorRef, onClose])

  if (!open || !pos) return null

  // 有档位查不到体积时才解释「—」，正常情况不多占一行。
  const anyMissing = !sizesLoading && items.some((item) => !sizes?.[item.value]?.bytes)

  return createPortal(
    <div
      className="quality-menu"
      ref={menuRef}
      role="menu"
      aria-label={`${sourceName}音质`}
      tabIndex={-1}
      style={pos}
    >
      <div className="quality-menu-head">
        <span>音质</span>
        <b>{sourceName}</b>
      </div>
      {items.map((item) => {
        const checked = item.value === value
        const size = sizes?.[item.value]
        return (
          <button
            key={item.value}
            type="button"
            role="menuitemradio"
            aria-checked={checked}
            aria-label={`${item.label}${
              sizesLoading
                ? ' 正在查询体积'
                : size?.bytes
                  ? ` ${formatFileSize(size.bytes)}`
                  : ' 暂无可用文件'
            }`}
            tabIndex={checked ? 0 : -1}
            className={`quality-menu-item ${checked ? 'is-current' : ''}`}
            onClick={() => onSelect(item.value)}
          >
            <span className="quality-menu-label">{item.label}</span>
            <span className="quality-menu-meta">
              <span className="quality-menu-size">{sizesLoading ? '…' : formatFileSize(size?.bytes)}</span>
              <span className="quality-menu-check">
                {checked && <Icon name="check" size={13} strokeWidth={2.2} />}
              </span>
            </span>
          </button>
        )
      })}
      {/* 两行固定，避免文案在 196px 里按字断行（“重载”被切开）。 */}
      <p className="quality-menu-note">
        体积＝该档实际大小
        <br />
        {anyMissing ? '— 无可用文件；切换即重载' : '切换即重载，保持进度'}
      </p>
    </div>,
    document.body,
  )
}
