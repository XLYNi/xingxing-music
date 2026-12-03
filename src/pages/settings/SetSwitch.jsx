/**
 * 设置页开关
 *
 * 统一使用 role="switch"：读屏读到的是开关状态，而不是普通按钮。
 */
/**
 * @typedef {Object} SetSwitchProps
 * @property {boolean} checked
 * @property {(on: boolean) => void} onChange
 * @property {string} label
 * @property {boolean} [disabled]
 */

/** @param {SetSwitchProps} props */
export default function SetSwitch({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      aria-label={label}
      disabled={disabled}
      className={`set-switch${checked ? ' is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="set-switch-knob" aria-hidden="true" />
    </button>
  )
}
