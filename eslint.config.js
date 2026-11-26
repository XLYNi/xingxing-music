import js from '@eslint/js'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import globals from 'globals'

export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'scripts/_oneoff/**',   // v2 重构期的一次性迁移脚本，结构早已过期，不参与规范检查
      '.css-backup/**',
    ],
  },

  // 渲染进程：浏览器环境 + ESM + JSX
  {
    files: ['src/**/*.{js,jsx}'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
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
      'no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'all', caughtErrorsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-cond-assign': ['warn', 'except-parens'],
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
      'no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'all', caughtErrorsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      // Node 19+ 把 crypto 挂成全局，而这里 3 个源文件是 `const crypto = require('crypto')`（CJS 习惯写法）
      'no-redeclare': ['error', { builtinGlobals: false }],
    },
  },

  // 构建期脚本：Node ESM
  {
    files: ['scripts/*.cjs', 'vite.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
]
