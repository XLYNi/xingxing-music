/*
 * 快捷键说明弹层
 * 只做展示：键位来自 lib/shortcutKeys，用户改过的组合由 props 覆盖默认值。
 */
import ModalMask from './ModalMask.jsx'
import ModalHead from './ModalHead.jsx'
import { DEFAULT_SHORTCUTS, SHORTCUT_ITEMS, shortcutLabel } from '../lib/shortcutKeys.js'

/** @typedef {{ current: HTMLDivElement | null }} DivRef */
/** @typedef {{ shortcutsRef: DivRef, onClose: () => void, shortcuts: Record<string, string> | undefined }} ShortcutsDialogProps */

/** @param {ShortcutsDialogProps} props */
export default function ShortcutsDialog({ shortcutsRef, onClose, shortcuts }) {
  /** @type {Record<string, string>} */
  const keys = { ...DEFAULT_SHORTCUTS, ...(shortcuts || {}) }
  const rows = SHORTCUT_ITEMS.map((item) => [shortcutLabel(keys[item.id]), item.label])
  rows.push(['1–9', '跳到 10%–90% 进度'])
  rows.push(['Esc', '关闭当前浮层（菜单 / 弹窗）'])
  return (
    <ModalMask onClose={onClose}>
      <div
        ref={shortcutsRef}
        className="login-modal shortcuts-modal"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="快捷键说明"
      >
        <ModalHead title="快捷键说明" onClose={onClose} closeLabel="关闭快捷键说明" />
        {/* 滚动区域必须能接键盘滚动，否则 axe 报 scrollable-region-focusable。 */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 滚动区域必须可聚焦，键盘用户才能滚动查看完整快捷键列表 */}
        <div className="shortcuts-list" role="region" tabIndex={0} aria-label="快捷键列表">
          {rows.map(([key, desc]) => (
            <div className="shortcut-row" key={`${key}-${desc}`}>
              <kbd>{key}</kbd>
              <span>{desc}</span>
            </div>
          ))}
        </div>
        <p className="shortcuts-foot">
          输入框聚焦时快捷键不生效；Esc 始终可关浮层。键位可在设置 →
          系统中修改。键盘媒体键与系统「正在播放」浮层同样支持播放控制。
        </p>
      </div>
    </ModalMask>
  )
}
