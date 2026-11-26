/* 弹层遮罩：点空白处关闭。
   键盘关闭路径是 Esc 和弹层里的关闭按钮，遮罩本身不进 Tab 序，也不该被读屏当成按钮，
   所以语义用 presentation 而不是硬塞 role="button"。
   点击判定用 target === currentTarget：点在弹层内部不会冒泡成"点遮罩"，
   六个弹层里原先各自写的 onClick={e => e.stopPropagation()} 因此可以删掉。 */

export default function ModalMask({ onClose, className = 'modal-mask', onContextMenu, children }) {
  return (
    <div
      className={className}
      role="presentation"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      onContextMenu={onContextMenu}
    >
      {children}
    </div>
  )
}
