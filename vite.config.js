import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    host: '127.0.0.1', // P2-12：显式绑定 IPv4，避免 wait-on 探测 localhost 时命中 [::1] 超时
    port: 5173,
    strictPort: true,
  },
})
