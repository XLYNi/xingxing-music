import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import ErrorBoundary from './ui/ErrorBoundary.jsx'
import { ConfirmProvider } from './ui/ConfirmDialog.jsx'
/* 级联层顺序只声明一次，必须在所有分层文件之前加载。 */
import './design/layers.css'
import './styles.css'
import './styles-2.css'
import './styles-3.css'
import './ui-v2.css'
import './ui-v2-2.css'
import './ui-v2-3.css'
import './ui-v2-4.css'
import './ui-liquid.css'
import './ui-liquid-2.css'
import './ui-liquid-3.css'
import './design/ui-liquid/02-content.css'
import './design/ui-liquid/03-playerbar.css'
import './design/ui-liquid/03-playerbar-2.css'
import './design/ui-liquid/03-playerbar-3.css'
import './design/ui-liquid/04-popovers-stage.css'
import './design/ui-liquid/04-popovers-stage-2.css'
import './design/ui-liquid/05-overlays.css'
import './design/ui-liquid/05-overlays-2.css'
import './design/ui-liquid/06-controls.css'
/*
 * 设计令牌与内容层标准材质。tokens 定义 --ios-* 命名空间；
 * content-layer 只作用于内容层元素，替代内容卡片上的位移折射。
 * 两者放在 ui-liquid.css 之后，保证层叠优先级。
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
