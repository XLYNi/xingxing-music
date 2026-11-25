// 等待 Vite 就绪后启动 Electron 窗口
// 同时清理宿主环境可能注入的 ELECTRON_RUN_AS_NODE，
// 否则 Electron 会以纯 Node 模式启动而无法打开 GUI。
const { spawn } = require('child_process')
const path = require('path')
const waitOn = require('wait-on')

const electronPath = require('electron')

// P2-12：显式探测 IPv4（Vite 已绑 127.0.0.1），避免 localhost 解析到 [::1] 导致误判超时
waitOn({ resources: ['http://127.0.0.1:5173'], timeout: 30000 })
  .then(() => {
    const env = { ...process.env, NODE_ENV: 'development' }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(electronPath, [path.join(__dirname, '..')], {
      stdio: 'inherit',
      env,
    })
    child.on('close', (code) => process.exit(code ?? 0))
  })
  .catch((err) => {
    console.error('等待 Vite 启动失败:', err.message)
    process.exit(1)
  })
