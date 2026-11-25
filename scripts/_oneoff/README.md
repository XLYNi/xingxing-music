# 一次性迁移脚本（已归档，不要重跑）

这些脚本是 v2 重构期间"把 App.jsx 拆成 hooks / pages / components / lib"的一次性工具，
执行完就已经过期：它们读的是**当时的** App.jsx 结构与行号，现在的代码早已不是那个形状，
再跑一遍会覆盖或错位内容。

保留的原因：回看"某一页/某个 hook 当初是怎么搬出来的"。

仍在服役的脚本留在上一级 `scripts/`：

- `electron-wait.cjs` —— `npm start` 用，等 Vite 就绪再拉起 Electron
- `clean-css.cjs` / `css-check.cjs` —— CSS 体检（重复选择器、`!important` 计数等）

| 文件 | 当初做什么 |
|---|---|
| `extract-components.jsx 系列`（components / components2） | 把 TrackRow / ScenarioCard / EntryCard / PlayAllButtons 搬进 `src/components/` |
| `extract-pages.cjs` | 按 nav 分支把十个页面搬进 `src/pages/` |
| `extract-kernel.cjs` | 播放内核整体搬成 `hooks/usePlaybackKernel.js` |
| `extract-events.cjs` | 音频事件搬成 `hooks/useAudioEvents.js` |
| `extract-lyrics.cjs` | 歌词段落搬成 `hooks/useLyrics.js` |
| `extract-search.cjs` | 搜索搬成 `hooks/useSearch.js` |
| `extract-eq.cjs` | 均衡器搬成 `hooks/useEqualizer.js` |
| `extract-utils.cjs` / `extract-parse.cjs` / `extract-scenes.cjs` | 工具函数、解析函数、场景常量搬进 `src/lib/` |
| `splice-pages.cjs` | 把搬完页面后的 App.jsx 拼接回可运行状态 |
| `gen-icons.cjs` | 生成 30 个 SVG 图标到 `src/ui/Icon.jsx` |
