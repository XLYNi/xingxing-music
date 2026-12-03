# 类型检查范围

`npm run typecheck` 现在由五层渐进检查加一层 strict 棘轮组成，但**仍不是**全量零错误的 TypeScript 类型安全门。

- `tsconfig.json`：真正做严格类型检查的是 `src/**/*.ts`（`prefs.ts`、`timeStore.ts`、`audioQuality.ts`）；`src/lib/**/*.js`、`src/hooks/**/*.js` 在第一层只被 `allowJs` 解析，`checkJs` 关闭；`src/lib` 的纯模块由下面的第三层补检。
- `tsconfig.check.json`：覆盖 `src/**/*.jsx`、`src/**/*.js`、`electron/**/*.cjs`、`scripts/**/*.cjs`、`vite.config.js`、`eslint.config.js`，只做语法/模块解析级检查。
- `tsconfig.checkjs.json`：渐进类型检查层，覆盖 `electron/net/**/*.cjs`、`electron/lib/**/*.cjs` 与 `src/lib/**/*.js`（纯播放/工具模块），开启 `checkJs: true`，但 `strict: false`、`noImplicitAny: false`。当前 0 错误。
- `tsconfig.checkjs-store.json`：store/window 渐进层，覆盖 `persistence`、`settings`、`audio-cache`、`trusted-paths`、`lyrics-window`、`main-window`、`tray` 七个文件；同样是 `checkJs: true`、`strict: false`。当前 0 错误。
- `tsconfig.checkjs-ui.json`：UI 渐进层，覆盖 `src/components/**/*.jsx`、`src/hooks/**/*.js`、`src/pages/**/*.jsx`、`src/App.jsx` 与 `src/types/**/*.d.ts`；开启 `checkJs: true`、`allowImportingTsExtensions: true`，`strict: false`、`noImplicitAny: false`，并使用浏览器侧的 `vite/client` 类型。组件/hooks/页面导入到的 `src/ui` 文件会随依赖一并检查。当前 0 错误。

`tsconfig.checkjs-ui.json` 解决的是 DOM/事件/导入路径/未定义字段这一层错误。共享边界（`EntryCard`/`ScenarioCard`/`AccountCard`/`PlayerBar`/`PlayerSettingsPopover`/`TrackRow`/`SettingsGroup`/`PlaybackArea` 与 `useSystemMedia`）已全部补具名 props typedef，`App` 的 `contextListsRef` 也从裸 `any` 收成索引类型。

`tsconfig.strict-ui.json` 对 `src/**/*.js(x)` 全量开启 `strict` 与 `noImplicitAny`，`npm run typecheck:strict` 通过 `typecheck-strict-baseline.json` 做按文件、按错误码的棘轮：存量 2355 条诊断（157 个文件）只能减少，新增文件或新增诊断会立即失败。基线不是“已清零”，也不能用 `// @ts-nocheck` 绕过；更新基线必须显式运行 `node scripts/typecheck-strict-ratchet.cjs --update` 并在评审中说明。下一步按 hooks、`src/ui`、pages 三批清理存量。

`electron/store/downloads.cjs`、`library-files.cjs`、`library-watch.cjs` 已完成 JSDoc 标注，但仍会通过 import 拖入 `audioMetadata`、`lxsource` 等旧音源适配器，暂不进门禁；下一步应先给这些适配器补类型或拆出纯数据层，再扩大 `tsconfig.checkjs-store.json` 的 include。

`src/pages/**` 与 `src/App.jsx` 已进入 `checkJs`，页面级数据形状与上下文值仍以宽松类型为主；下一步可按页面逐步补 `@typedef`。`test/checkjs-ui-scope.test.mjs` 会守住共享边界的具名 props 类型，防止回退成 `@param {any} props` 或 `NamedExoticComponent<any>`；`test/typecheck-strict.test.mjs` 会守住 strict 配置和基线棘轮不被人为关闭。

其余保障：

- `.jsx` 的组件行为由 Vitest + Testing Library 覆盖，构建由 Vite 覆盖，运行时由 `npm run smoke` / `npm run test:runtime` 覆盖，舞台/深色视觉由 `npm run test:visual` 覆盖。
- ESLint 对 `src/hooks/**/*.js` 与 `electron/**/*.cjs` 启用类型感知的 `no-floating-promises` / `no-misused-promises`；它只覆盖 Promise 使用方式，不等于变量/返回值类型安全。

不要把 `npm run typecheck` 通过当成“全量类型安全”。
