import { useRef } from 'react'

/*
 * 弹层遮罩：点空白处关闭。键盘关闭路径是 Esc 和弹层里的关闭按钮，遮罩本身不进 Tab 序，也不该被读屏当成按钮，所以语义用 presentation 而不是硬塞 role="button"。
 * 点击判定不能只看最终 click target：从面板内部拖到遮罩松手时，click 的 target
 * 仍可能是遮罩。必须 pointerdown 与 pointerup 都发生在遮罩本身才关闭。
 */

/** @param {{ onClose?: () => void, className?: string, onContextMenu?: (event: import('react').MouseEvent) => void, children?: import('react').ReactNode }} props */
export default function ModalMask({
  onClose,
  className = 'modal-mask',
  onContextMenu = undefined,
  children = null,
}) {
  const downOnMaskRef = useRef(false)
  const upOnMaskRef = useRef(false)
  return (
    <div
      className={className}
      role="presentation"
      onPointerDown={(e) => {
        downOnMaskRef.current = e.target === e.currentTarget
        upOnMaskRef.current = false
      }}
      onPointerUp={(e) => {
        upOnMaskRef.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        const shouldClose = downOnMaskRef.current && upOnMaskRef.current && e.target === e.currentTarget
        downOnMaskRef.current = false
        upOnMaskRef.current = false
        if (shouldClose && typeof onClose === 'function') onClose()
      }}
      onPointerCancel={() => {
        downOnMaskRef.current = false
        upOnMaskRef.current = false
      }}
      onContextMenu={onContextMenu}
    >
      {children}
    </div>
  )
}
