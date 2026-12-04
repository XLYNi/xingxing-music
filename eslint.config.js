import js from '@eslint/js'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import tsParser from '@typescript-eslint/parser'
import tsPlugin from '@typescript-eslint/eslint-plugin'
import globals from 'globals'

export default [
  {
    ignores: ['dist/**', 'node_modules/**'],
  },

  // 渲染进程：浏览器环境 + ESM + JSX
  {
    files: ['src/**/*.{js,jsx}'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      // 渲染层只允许浏览器全局；混入 node globals 会掩盖 process/Buffer 误用。
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { react, 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    settings: { react: { version: 'detect' } },
    rules: {
      ...js.configs.recommended.rules,
      ...react.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      // 这个项目不用 PropTypes（props 靠单一 props 对象注入）也不需要 React 默认导入
      'react/prop-types': 'off',
      'react/react-in-jsx-scope': 'off',
      // 未使用变量降级为提醒；允许下划线前缀与空 catch（大量 try/catch 是主动忽略）
      'no-unused-vars': [
        'warn',
        { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'all', caughtErrorsIgnorePattern: '^_' },
      ],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-cond-assign': ['warn', 'except-parens'],
      // 可滚动 region 需要 tabIndex 才能用键盘滚动（axe scrollable-region-focusable）。
      // 只放行 region，其余非交互元素仍禁止进 Tab 序。
      'jsx-a11y/no-noninteractive-tabindex': ['error', { roles: ['region'] }],
    },
  },

  // 纯音乐播放器的音频出口没有、也不可能有字幕轨：media-has-caption 只对承载
  // 对白/解说的媒体成立。豁免收敛到这一个文件，其余文件仍受该规则约束。
  {
    files: ['src/ui/AudioOutlet.jsx'],
    rules: { 'jsx-a11y/media-has-caption': 'off' },
  },

  // 渲染层 TypeScript：此前 .ts 既不在 lint 也不接 typescript-eslint 解析器。
  // 只做语法与非类型感知规则，避免引入需要 projectService 的慢检查。
  {
    files: ['src/**/*.ts'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parser: tsParser,
      globals: { ...globals.browser },
    },
    plugins: { '@typescript-eslint': tsPlugin },
    rules: {
      ...js.configs.recommended.rules,
      ...tsPlugin.configs.recommended.rules,
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'all', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },

  // 高风险异步 hooks：启用类型感知的 Promise 规则（需要 tsconfig.json 的 program）
  {
    files: ['src/hooks/**/*.js'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { '@typescript-eslint': tsPlugin },
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: true }],
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
    },
  },

  // 主进程 / preload：类型感知的 Promise 规则。tsconfig.check 只做解析级，
  // 因此这里主要拦“忘记 await / 把 Promise 传给 void 回调”这类真实异步缺陷。
  {
    files: ['electron/**/*.cjs'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: './tsconfig.check.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { '@typescript-eslint': tsPlugin },
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: true }],
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
    },
  },

  // 主进程 / preload：CommonJS + Node 环境
  {
    files: ['electron/**/*.cjs'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      // 必须用 commonjs：这些文件是 CJS 模块作用域，`if (!gotLock) { app.quit(); return }`
      // 这类顶层 return 在 Node 里合法（模块包装函数），但 sourceType=script 会被判成语法错误
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': [
        'warn',
        { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'all', caughtErrorsIgnorePattern: '^_' },
      ],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      // Node 19+ 把 crypto 挂成全局，而这里 3 个源文件是 `const crypto = require('crypto')`（CJS 习惯写法）
      'no-redeclare': ['error', { builtinGlobals: false }],
    },
  },

  // 桌面歌词窗的浏览器脚本（从 HTML 内联块抽出，按 script 顺序共享全局词法环境）
  {
    files: ['electron/desktop-lyrics*.js'],
    ...js.configs.recommended,
    rules: {
      ...js.configs.recommended.rules,
      // 五个 classic script 共享顶层绑定；逐文件 lint 看不到别的文件的引用与声明，交给类型门兜底。
      'no-undef': 'off',
      'no-unused-vars': 'off',
    },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: { ...globals.browser },
    },
  },

  // 构建期脚本（CJS）：至少跑 recommended，避免语法/未定义/重复键从质量门漏掉
  {
    files: ['scripts/**/*.cjs'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': 'off',
    },
  },
  // 构建配置与测试（ESM）
  {
    files: ['vite.config.js', 'test/**/*.mjs'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': 'off',
    },
  },
  // 组件测试与 Vitest 配置：JSX + 浏览器 DOM + Node 配置对象
  {
    files: ['test/ui/**/*.{js,jsx}', 'vitest.config.js'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': 'off',
    },
  },
  // 探针脚本：Node ESM；只查真正的语法/未定义错误，不追风格
  {
    files: ['tools/**/*.mjs'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      // 一次性探针脚本：保留中途取样的变量便于按需打印，不把未使用当问题
      'no-unused-vars': 'off',
    },
  },
]
