import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import ErrorBoundary from './ui/ErrorBoundary.jsx'
import { ConfirmProvider } from './ui/ConfirmDialog.jsx'
/* 级联层顺序只声明一次，必须在所有分层文件之前加载。 */
import './design/layers.css'
/*
 * legacy 三个次层各自按「域」拆成独立文件，不再按原文件行数机械切段。
 * 每个文件只放一个域（标题栏 / 侧栏 / 播放条 / 列表 / 卡片 / 弹层 …），
 * 文件名直接说明内容。导入顺序固定为：
 *   legacy.styles → legacy.v2 → legacy.liquid，层内按域固定序。
 * 规则内部顺序与原拼接一致，因此像素输出不变（见 test/css-regroup.test.mjs）。
 */
import './legacy/styles/titlebar.css'
import './legacy/styles/sidebar.css'
import './legacy/styles/search.css'
import './legacy/styles/playerbar.css'
import './legacy/styles/tracklist.css'
import './legacy/styles/card.css'
import './legacy/styles/discover.css'
import './legacy/styles/stage.css'
import './legacy/styles/history.css'
import './legacy/styles/downloads.css'
import './legacy/styles/modal.css'
import './legacy/styles/account.css'
import './legacy/styles/base.css'
import './legacy/v2/titlebar.css'
import './legacy/v2/sidebar.css'
import './legacy/v2/search.css'
import './legacy/v2/playerbar.css'
import './legacy/v2/tracklist.css'
import './legacy/v2/card.css'
import './legacy/v2/stage.css'
import './legacy/v2/modal.css'
import './legacy/v2/base.css'
import './legacy/liquid/titlebar.css'
import './legacy/liquid/sidebar.css'
import './legacy/liquid/search.css'
import './legacy/liquid/playerbar.css'
import './legacy/liquid/tracklist.css'
import './legacy/liquid/card.css'
import './legacy/liquid/stage.css'
import './legacy/liquid/settings.css'
import './legacy/liquid/modal.css'
import './legacy/liquid/wall.css'
import './legacy/liquid/account.css'
import './legacy/liquid/base.css'
/*
 * 设计令牌与内容层标准材质。tokens 定义 --ios-* 命名空间；
 * content-layer 只作用于内容层元素，替代内容卡片上的位移折射。
 * 两者放在 legacy 之后，保证层叠优先级。
 */
import './design/tokens.css'
import './design/content-layer.css'
import './design/functional-layer.css'
/* 可访问性兜底固定最后加载：只补焦点环/强制配色/高对比，不做视觉设计。 */
import './design/a11y.css'
/* 少量必须保留在层外的例外桥；只写经过核对的选择器。 */
import './design/overrides.css'
import { installGlassSurfaces } from './ui/glassSurfaces.js'
import { installWheelSmooth } from './ui/wheelSmooth.js'
import { installDragGhost } from './ui/dragGhost.js'
import { installDragAutoscroll } from './ui/dragAutoscroll.js'
import { installPressFx } from './ui/pressFx.js'

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('找不到应用挂载节点 #root')
ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <ErrorBoundary>
      <ConfirmProvider>
        <App />
      </ConfirmProvider>
    </ErrorBoundary>
  </React.StrictMode>,
)

// 全局装饰器逐个隔离安装。某个模块初始化失败时只记一条错误，不能让后面的滚轮/拖拽/按压全部跟着不装。
// 安装函数若返回 cleanup，就登记起来；HMR 销毁时按名字卸载，避免 document 监听重复叠加。
const installed = new Map()
function installSafely(/** @type {string} */ name, /** @type {() => void | (() => void)} */ fn) {
  try {
    const cleanup = fn()
    if (typeof cleanup === 'function') installed.set(name, cleanup)
  } catch (err) {
    console.error(`[install:${name}]`, err)
  }
}
function uninstallSafely(/** @type {string} */ name) {
  const cleanup = installed.get(name)
  if (!cleanup) return
  installed.delete(name)
  try {
    cleanup()
  } catch (err) {
    console.error(`[uninstall:${name}]`, err)
  }
}
function uninstallAll() {
  for (const name of [...installed.keys()]) uninstallSafely(name)
}
if (import.meta.hot) import.meta.hot.dispose(uninstallAll)

// 弹窗 / 右键菜单 / 播放器设置浮层：挂同一套 backdrop 折射玻璃
installSafely('glass-surfaces', installGlassSurfaces)

// 滚轮平滑 + 惯性：只接管鼠标滚轮，触摸板与降低动态模式原样放行
installSafely('wheel-smooth', installWheelSmooth)

// 自绘拖拽预览：关掉平台缩略图，改为跟手卡片（只挂在 document 上监听，零成本）
installSafely('drag-ghost', installDragGhost)

// 拖动中的列表边缘自动滚动：原生那套在桌面不给我们用，队列又不设上限，必须自己带
installSafely('drag-autoscroll', installDragAutoscroll)

// 按压形变：全局一套真弹簧（按下 1.10/0.90、松手 ζ0.6 弹一下、拖动按速度拉长）
installSafely('press-fx', installPressFx)
