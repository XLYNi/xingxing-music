import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// UI 覆盖率只统计组件、hooks、页面与 App 装配层；lib/electron 由 c8 的 core 门单独统计。
// 阈值取当前实测值下方的整点，先挡住回退，再随补测逐步上调。
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['test/ui/setup.js'],
    include: ['test/ui/**/*.test.jsx'],
    css: false,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: [
        'src/components/**/*.jsx',
        'src/hooks/**/*.js',
        'src/hooks/**/*.jsx',
        'src/pages/**/*.jsx',
        'src/ui/**/*.jsx',
        'src/App.jsx',
      ],
      exclude: ['**/*.test.*', 'src/**/*.d.ts'],
      reporter: ['text-summary'],
      thresholds: {
        lines: 19,
        statements: 19,
        branches: 48,
        functions: 40,
      },
    },
  },
})
