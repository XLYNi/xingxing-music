/**
 * 窗口控制按钮
 *
 * 固定挂在 #root 下而不是 .app 内：舞台页是全屏 fixed 层，标题栏的拖拽热区
 * 会把按钮排除出命中测试，只有放在拖拽层之外三个按钮才始终可点。
 */
import { ElectronAPI } from '../lib/trackUtils.js'

/** @param {{ isMaximized: boolean }} props */
export default function WindowControls({ isMaximized }) {
  return (
    <div className="titlebar-controls">
      <button type="button" onClick={() => ElectronAPI()?.minimize?.()} title="最小化" aria-label="最小化">
        <svg viewBox="0 0 12 12">
          <line x1="2" y1="6" x2="10" y2="6" />
        </svg>
      </button>
      <button
        type="button"
        onClick={() => ElectronAPI()?.maximize?.()}
        title={isMaximized ? '还原' : '最大化'}
        aria-label={isMaximized ? '还原' : '最大化'}
        aria-pressed={isMaximized}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          {isMaximized ? (
            <>
              <rect x="2.5" y="4" width="5.5" height="5.5" rx="1" />
              <path d="M4.5 4V3.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H8" />
            </>
          ) : (
            <rect x="2.5" y="2.5" width="7" height="7" rx="1" />
          )}
        </svg>
      </button>
      <button
        type="button"
        className="close"
        onClick={() => ElectronAPI()?.close?.()}
        title="关闭"
        aria-label="关闭"
      >
        <svg viewBox="0 0 12 12">
          <line x1="2.5" y1="2.5" x2="9.5" y2="9.5" />
          <line x1="9.5" y1="2.5" x2="2.5" y2="9.5" />
        </svg>
      </button>
    </div>
  )
}
