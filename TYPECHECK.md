# 类型检查范围

`npm run typecheck` 目前**不是**全量 TypeScript 类型安全门。

- 真正做严格类型检查的只有 `src/**/*.ts`（当前是 `prefs.ts`、`timeStore.ts`、`audioQuality.ts`）。
- `tsconfig.json` 已把 `src/lib/**/*.js`、`src/hooks/**/*.js` 纳入 `allowJs` 解析范围，但 `checkJs: false`：这一层只保证这些文件能被 TypeScript 解析，不检查隐式 `any`、参数类型或返回值。
- `.jsx` 组件仍未纳入 `tsc`，由 ESLint、Vite 构建和运行时回归覆盖。

后续把核心 hook / 工具迁到 `.ts`，或在单文件加 `// @ts-check` 并逐个修完类型错误，才能扩大严格检查范围。不要把 `npm run typecheck` 通过当成“全量类型安全”。
