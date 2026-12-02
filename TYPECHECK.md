# 类型检查范围

`npm run typecheck` 目前**不是**全量 TypeScript 类型安全门。

- 真正做严格类型检查的只有 `src/**/*.ts`（当前是 `prefs.ts`、`timeStore.ts`、`audioQuality.ts`）。
- `tsconfig.json` 把 `src/lib/**/*.js`、`src/hooks/**/*.js` 纳入 `allowJs` 解析，但 `checkJs: false`：只保证能被 TypeScript 解析，不检查隐式 `any`、参数类型或返回值。
- `tsconfig.check.json` 覆盖 `src/**/*.jsx`、`src/**/*.js`、`electron/**/*.cjs`、`scripts/**/*.cjs`、`vite.config.js`、`vitest.config.js`，同样只做语法/模块解析级检查；`checkJs` 仍关闭。
- `.jsx` 的组件行为由 Vitest + Testing Library 覆盖，构建由 Vite 覆盖，运行时由 `npm run smoke` / `npm run test:runtime` 覆盖。
- ESLint 对 `src/hooks/**/*.js` 与 `electron/**/*.cjs` 启用类型感知的 `no-floating-promises` / `no-misused-promises`；它只覆盖 Promise 使用方式，不等于变量/返回值类型安全。

后续把核心 hook / 工具迁到 `.ts`，或在单文件加 `// @ts-check` 并逐个修完类型错误，才能扩大严格检查范围。不要把 `npm run typecheck` 通过当成“全量类型安全”。
