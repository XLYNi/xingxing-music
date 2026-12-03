/**
 * 应用外壳：只负责标题栏、侧栏、内容区、舞台层与播放条的固定骨架。
 *
 * 状态仍全部留在 App：这里不订阅 Context、不发请求，只把已经算好的节点放到
 * 原来的 DOM 位置。这样拆文件不会改变任何 CSS 选择器或兄弟顺序。
 */
import Icon from './Icon.jsx'
import Wall from './Wall.jsx'
import WindowControls from '../components/WindowControls.jsx'

/**
 * @typedef {Object} AppFrameProps
 * @property {boolean} isMaximized
 * @property {string} theme
 * @property {import('react').ReactNode} sidebar
 * @property {import('react').ReactNode} content
 * @property {string} [contentClassName]
 * @property {import('react').RefObject<HTMLDivElement | null>} contentRef
 * @property {import('react').ReactNode} [children]
 */

/** @param {AppFrameProps} props */
export default function AppFrame({
  isMaximized,
  theme,
  sidebar,
  content,
  contentClassName = 'content',
  contentRef,
  children,
}) {
  return (
    <>
      {/* 窗口按钮放在 .app 外面：舞台页是全屏 fixed 层，放在 .app/.titlebar 里
        会被拖拽区排除出命中测试，导致右上角三个按钮点不动。固定在 #root 下即可。 */}
      <WindowControls isMaximized={isMaximized} />
      <div className="app">
        {/* 液态玻璃：壁纸由 shader 画，玻璃面板采样同一函数做折射 */}
        <Wall dark={theme === 'dark'} />
        <div className="bg-texture" />

        <header className="titlebar">
          {/* 拖拽热区只铺到窗口按钮左边，保留整条标题栏可拖动，
            同时不再让拖拽区盖住右上角的三个 real DOM 按钮。 */}
          <div className="titlebar-drag" aria-hidden="true" />
          <div className="titlebar-brand">
            <span className="brand-star">
              <Icon name="sparkle" size={16} />
            </span>
            <span className="brand-name">
              星星<span className="brand-music">Music</span>
            </span>
          </div>
        </header>

        <div className="body">
          {sidebar}
          <main className={contentClassName} ref={contentRef}>
            {content}
          </main>
        </div>

        {children}
      </div>
    </>
  )
}
