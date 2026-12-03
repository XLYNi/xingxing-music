# 类型检查范围

`npm run typecheck` 现在由七层渐进检查、两层 strict 棘轮和一层显式 any 预算组成。`src` 的 strict 与显式 any 都已清零；Electron 的 `.cjs` 模块已全部进入 strict 程序，并已全部清零诊断，`typecheck-electron-strict-baseline.json` 只保留 0 条基线，任何新增诊断都会立即失败。桌面歌词脚本 `electron/desktop-lyrics.js` 单独进入 DOM 口径的 strict 层（`tsconfig.checkjs-lyrics.json`），同样 0 诊断；`electron/lx/CCNET.js` 与 `electron/lx/xinghai-music-sourcev3.2.22.js` 属第三方单文件引擎，保留原样，不纳入类型门与 any 预算。

- `tsconfig.json`：真正做严格类型检查的是 `src/**/*.ts`（`prefs.ts`、`timeStore.ts`、`audioQuality.ts`）；`src/lib/**/*.js`、`src/hooks/**/*.js` 在第一层只被 `allowJs` 解析，`checkJs` 关闭；`src/lib` 的纯模块由下面的第三层补检。
- `tsconfig.check.json`：覆盖 `src/**/*.jsx`、`src/**/*.js`、`electron/**/*.cjs`、`scripts/**/*.cjs`、`vite.config.js`、`eslint.config.js`，只做语法/模块解析级检查。
- `tsconfig.checkjs.json`：`electron/net/**/*.cjs`、`electron/lib/**/*.cjs` 与 `src/lib/**/*.js`，开启 `checkJs: true`、`strict: true`、`noImplicitAny: true`。当前 0 错误。
- `tsconfig.checkjs-store.json`：store/window 零诊断层，覆盖 `persistence`、`settings`、`audio-cache`、`trusted-paths`、`lyrics-window`、`main-window`、`tray` 七个文件；`checkJs: true`、`strict: true`。当前 0 错误。
- `tsconfig.checkjs-ui.json`：UI 渐进层，覆盖 `src/components/**/*.jsx`、`src/hooks/**/*.js`、`src/pages/**/*.jsx`、`src/App.jsx` 与 `src/types/**/*.d.ts`；开启 `checkJs: true`、`allowImportingTsExtensions: true`、`strict: true`、`noImplicitAny: true`，并使用浏览器侧的 `vite/client` 类型。组件/hooks/页面导入到的 `src/ui` 文件会随依赖一并检查。当前 0 错误。
- `tsconfig.checkjs-electron.json`：全量 Electron strict 层，覆盖 `electron/**/*.cjs`（含 `preload.cjs`、`main.cjs`、`store/*`、`lx/*` 与各音源适配器），`checkJs: true`、`strict: true`、`noImplicitAny: true`。`preload.cjs` 通过命名空间对象的 API typedef 取得上下文类型，其余模块已全部清零；`typecheck-electron-strict-baseline.json` 当前为 0 条基线，只用于拦截新增诊断。
- `tsconfig.checkjs-lyrics.json`：桌面歌词窗口渲染脚本层，覆盖 `electron/desktop-lyrics.js` 与 `electron/types/lyrics-window.d.ts`，`lib` 补 `DOM`/`DOM.Iterable`，`checkJs`、`strict`、`noImplicitAny` 全开。该脚本运行在独立 `BrowserWindow` 中，`preload` 暴露的 `window.lyricsAPI` 契约由 d.ts 固化。当前 0 错误。

`tsconfig.checkjs-ui.json` 解决的是 DOM/事件/导入路径/未定义字段这一层错误。共享边界（`EntryCard`/`ScenarioCard`/`AccountCard`/`PlayerBar`/`PlayerSettingsPopover`/`TrackRow`/`SettingsGroup`/`PlaybackArea` 与 `useSystemMedia`）已全部补具名 props typedef，`App` 的 `contextListsRef` 也从裸 `any` 收成索引类型。跨进程边界由 `src/types/electronApi.d.ts` 统一声明：按 preload 命名空间拆成 `LibraryApi`/`DownloadsApi`/`CacheApi`/`MediaApi`/`SearchApi`/`QqApi`/`NeteaseApi`/`QishuiApi`/`LxApi`/`AuthApi`/`PlaybackApi`/`LyricsFlatApi`/`WindowApi`/`DataApi`/`SettingsApi`/`DangerApi`，再用 `ElectronFlatApi` 交集合成 `ElectronAPI()` 的扁平返回类型；`window.electronAPI` 的命名空间形状由 `ElectronRawApi` 描述，不再靠 `Record<string, CallableFunction>` 动态字典猜方法。

`tsconfig.strict-ui.json` 对 `src/**/*.js(x)` 全量开启 `strict` 与 `noImplicitAny`，`npm run typecheck:strict` 通过 `typecheck-strict-baseline.json` 做按文件、按错误码的棘轮：存量已清零（0 条诊断），新增文件或新增诊断会立即失败。`tsconfig.checkjs-electron.json` 对 `electron/**/*.cjs` 做同样的事，`npm run typecheck:strict:electron` 使用 `typecheck-electron-strict-baseline.json`，当前同样为 0 条存量；两个基线都不是“永远不会再出错”，也不能用 `// @ts-nocheck` 绕过；更新基线必须显式运行对应 ratchet 的 `--update` 并在评审中说明。

`npm run typecheck:any` 使用 `scripts/typecheck-any-ratchet.cjs` 与 `typecheck-any-baseline.json`，按文件统计 `src/**` 与 `electron/**/*.{cjs,js}` 的显式 `any` 行数，扫描时排除 `electron/lx/CCNET.js`、`electron/lx/xinghai-music-sourcev3.2.22.js` 两个第三方单文件引擎（当前全仓 0 行、0 个文件）。排除名单不是口头约定：`tools/vendor/vendor-lock.json` 记录两份脚本的 SHA-256 与字节数，`npm run vendor:check`（已串进 `npm test`）校验字节一致、两处名单同源，并枚举 electron/lx 下的 .js 断言无一漏登（新增第三方脚本不入锁即失败），`test/vendor-lock.test.mjs` 再把手写排除、棘轮基线、测试链三处锁在一起；升级 vendor 只能走 `npm run vendor:update` 显式重写。strict 清零只代表没有隐式 `any` 与空值错误；JSDoc / 断言里的显式 `any` 仍会关闭形状检查，所以这一层单独设预算：当前预算为 0，任何新增显式 `any` 都会失败。主进程与渲染层共用同一份预算，不存在“Electron 归零但不设门禁”的口子。如确有跨进程任意 JSON 需要，必须用 `unknown` 或具体 `@typedef`，不允许直接调高预算掩盖新 `any`。

`electron/store/downloads.cjs`、`library-files.cjs`、`library-watch.cjs` 已进入全量 Electron strict 棘轮，不再是类型门盲区；它们通过 import 拖入的 `audioMetadata`、`lxsource` 等音源适配器也已随本轮清零。后续新增逻辑必须保持 0 诊断，遇到第三方或动态 JSON 边界应在评审中说明类型收口方式，而不是提高基线。

`src/pages/**` 与 `src/App.jsx` 已进入 `checkJs`，页面级数据形状与上下文值已补跨层 typedef，显式 `any` 已清零；下一步是把渐进层的 `strict` 打开，让空值与隐式 `any` 也进入门禁。`test/checkjs-ui-scope.test.mjs` 会守住共享边界的具名 props 类型，防止回退成 `@param {any} props` 或 `NamedExoticComponent<any>`；`test/typecheck-strict.test.mjs` 会守住 strict 配置和基线棘轮不被人为关闭；`test/typecheck-any-ratchet.test.mjs` 会校验 any 预算明细一致且当前代码未超预算。

其余保障：

- `.jsx` 的组件行为由 Vitest + Testing Library 覆盖，构建由 Vite 覆盖，运行时由 `npm run smoke` / `npm run test:runtime` 覆盖，25 个页面/弹层/窄窗/桌词明暗状态的视觉回归由 `npm run test:visual` 覆盖。
- ESLint 对 `src/hooks/**/*.js` 与 `electron/**/*.cjs` 启用类型感知的 `no-floating-promises` / `no-misused-promises`；它只覆盖 Promise 使用方式，不等于变量/返回值类型安全。

不要把 `npm run typecheck` 通过当成“全量类型安全”。
