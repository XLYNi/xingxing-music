import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['test/ui/setup.js'],
    include: ['test/ui/**/*.test.jsx'],
    css: false,
    restoreMocks: true,
  },
})
