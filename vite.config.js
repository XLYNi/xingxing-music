import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { injectCsp } = require('./electron/net/csp.cjs')

// index.html 只留 CSP 占位符，构建/开发都从 electron/net/csp.cjs 注入。
// dev 下 Vite/React Refresh 会向 index.html 注入内联 module preamble，所以 serve
// 阶段用 buildCsp(true) 临时放开 unsafe-inline 与本地 HMR ws；构建产物保持严格策略。
function cspPlugin() {
  let isDev = false
  return {
    name: 'single-source-csp',
    enforce: 'pre',
    configResolved(config) {
      isDev = config.command === 'serve'
    },
    transformIndexHtml(html) {
      return injectCsp(html, isDev)
    },
  }
}

export default defineConfig({
  plugins: [cspPlugin(), react()],
  base: './',
  server: {
    host: '127.0.0.1', // 显式绑定 IPv4，避免 wait-on 探测 localhost 时命中 [::1] 超时
    port: 5173,
    strictPort: true,
  },
  build: {
    // Electron 45 自带 Chromium 140，按实际内核编译，避免为已不存在的旧浏览器降级。
    target: 'chrome140',
    // 保留隐藏 sourcemap：崩溃栈能映射到源码行号，但构建产物不公开引用。
    sourcemap: 'hidden',
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        // React 运行时单独成块：业务代码改动不会让整包缓存失效。
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler'))
            return 'vendor-react'
          return undefined
        },
      },
    },
  },
})
