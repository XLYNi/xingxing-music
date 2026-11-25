import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import ErrorBoundary from './ui/ErrorBoundary.jsx'
import './styles.css'
import './ui-v2.css'
import './ui-liquid.css'
/* 阶段 1/2：设计令牌与内容层标准材质。
   tokens 只定义 --ios-* 新命名空间，不覆盖旧变量；
   content-layer 只在内容层元素上生效，用来替代被移出白名单的折射。
   两者都必须放在 ui-liquid.css 之后，保证优先级。 */
import './design/tokens.css'
import './design/content-layer.css'
import './design/functional-layer.css'
import { installGlassSurfaces } from './ui/glassSurfaces.js'
import { installWheelSmooth } from './ui/wheelSmooth.js'
import { installDragGhost } from './ui/dragGhost.js'
import { installDragAutoscroll } from './ui/dragAutoscroll.js'
import { installPressFx } from './ui/pressFx.js'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
)

// 弹窗 / 右键菜单 / 播放器设置浮层：挂同一套 backdrop 折射玻璃
installGlassSurfaces()

// 滚轮平滑 + 惯性：只接管鼠标滚轮，触摸板与降低动态模式原样放行
installWheelSmooth()

// 自绘拖拽预览：关掉平台缩略图，改为跟手卡片（只挂在 document 上监听，零成本）
installDragGhost()

// 拖动中的列表边缘自动滚动：原生那套在桌面不给我们用，队列又不设上限，必须自己带
installDragAutoscroll()

// 按压形变：全局一套真弹簧（按下 1.10/0.90、松手 ζ0.6 弹一下、拖动按速度拉长）
installPressFx()
