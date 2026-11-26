# 星星music

本地 + 在线音乐播放器，Electron + React（Vite）桌面客户端，视觉为 iOS 液态玻璃（Liquid Glass）风格。
玻璃只用于功能层（导航、播放条、弹层、控件），内容层不叠玻璃。

## 开发

```bash
npm install
npm run start        # vite (5173) + 等端口就绪后启动 Electron
```

只启动其中一半：

```bash
npm run dev          # 仅渲染层
npm run electron     # 仅 Electron（需 5173 已在跑）
```

调试时可给 Electron 加 CDP：

```bash
node_modules/electron/dist/electron.exe . --remote-debugging-port=9222
```

## 检查

```bash
npm run lint         # eslint src electron（含 jsx-a11y）
npm run test         # CSS 静态检查 + lint
npm run check        # test + vite build
```

运行时探针在 `tools/probe/`（需要 5173 与 9222 同时在跑）：

| 脚本 | 用途 |
| --- | --- |
| `audit.mjs` | 侧栏 11 页巡检，收集 console 错误/警告 |
| `stage-cycle.mjs [n]` | 播放页开合，校验条几何复位 |
| `smoke-ps.mjs` | 播放设置弹层开 / Esc / 点遮罩 |
| `func-sweep.mjs` | 搜索、队列、歌词弹层、主题、播放控制 |
| `responsive-check.mjs` | 窄窗（900×600 / 860×560）横向溢出 |
| `desktop-lyrics-check.mjs` | 桌面歌词浮窗内容与开关窗 |
| `ipc-audit.mjs` | main 注册 / preload 暴露的 IPC 双向差集 |
| `css-dead-classes.mjs` | CSS 类名是否有 DOM/JS 引用 |

跑运行时探针前先 `Page.reload`：Vite HMR 的中间态会产生 `Failed to reload /src/App.jsx` 之类假错误。

## 打包（Windows）

```bash
npm run dist:dir     # 只出 release/win-unpacked，便于先验证
npm run dist         # NSIS 安装包 + 便携版 exe
```

- 产物在 `release/`（已 gitignore）。
- `build.electronDist` 指向 `node_modules/electron/dist`，打包不再从 GitHub 下 Electron；
  内网/离线环境只需预先装好 `electron`。
- 首次打 NSIS 需要 electron-builder 的 `nsis / 7zip / winCodeSign` 工具包。GitHub 不可达时设镜像：

```bash
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run dist
```

- 未配置代码签名证书时会跳过签名（Windows SmartScreen 会提示未知发布者）；正式分发前应配置证书。

## 目录

```
electron/          主进程：窗口、IPC、协议、第三方音源/登录
  main.cjs         入口、协议注册、IPC、CSP/权限策略
  lxsource.cjs     落雪 CCNET 音源（vm 沙箱，禁用动态代码生成）
  qqmusic.cjs / netease-source.cjs / qishui-source.cjs
  preload.cjs      渲染层 API 白名单（contextBridge）
src/
  App.jsx          应用编排（播放内核、页面装配、弹层）
  components/      PlayerBar、ModalMask、TrackRow 等通用件
  pages/           11 个侧栏页面 + 播放页
  hooks/           播放/搜索/歌词/焦点陷阱等
  ui/              玻璃、滑杆、导航液态件、GL 舞台
  design/          设计 token、内容层/功能层样式
tools/probe/       运行时 CDP 探针
scripts/           构建辅助（等待端口、CSS 检查）
```
