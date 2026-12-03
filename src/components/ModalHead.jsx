/*
 * 弹层头：标题行 + 返回键 + 关闭键
 *
 * 六个弹层原来各写一遍标题层级、关闭键位置与 aria，收成一个组件后只维护一处；
 * 返回键只在需要时传。
 */
/** @typedef {{
 *   title: import('react').ReactNode,
 *   onClose: () => void,
 *   closeLabel?: string,
 *   back?: import('react').ReactNode,
 *   closeDisabled?: boolean,
 * }} ModalHeadProps */
/* 六个弹层头逐字重复，标题层级、关闭键位置和 aria 各写一遍。收成一个组件后，标题行/返回键/关闭键只维护一处；返回键只在需要时传。 */
/** @param {ModalHeadProps} props */
export default function ModalHead({
  title,
  onClose,
  closeLabel = '关闭',
  back = null,
  closeDisabled = false,
}) {
  return (
    <div className="modal-head">
      <div className="modal-title-row">
        {back}
        <h3>{title}</h3>
      </div>
      <button
        type="button"
        className="modal-close"
        onClick={onClose}
        disabled={closeDisabled}
        aria-label={closeLabel}
      >
        ×
      </button>
    </div>
  )
}
