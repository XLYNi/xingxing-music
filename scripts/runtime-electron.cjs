/*
 * 运行时回归编排：启动 Vite（5173）→ 启动真实 Electron（CDP 9222）→ 刷新渲染层
 * 并巡检 11 页 console。CI 与本地都可直接跑，不再要求手工先开两个进程。
 * 9222 已有实例时复用，方便对着正在调试的窗口跑同一套巡检。
 */
const { spawn, spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const waitOn = require('wait-on')
const electronPath = require('electron')

const root = path.join(__dirname, '..')
const dataDir = path.join(os.tmpdir(), `xingxing-runtime-data-${process.pid}`)
fs.mkdirSync(dataDir, { recursive: true })
const npmCli = process.env.npm_execpath
const children = new Set()
let finished = false

function killTree(child) {
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    } else {
      child.kill()
    }
  } catch (_) {
    // 子进程可能已退出；收尾不因 kill 失败改变回归结果
  }
}

function stop(code) {
  if (finished) return
  finished = true
  for (const child of children) killTree(child)
  try {
    fs.rmSync(dataDir, { recursive: true, force: true })
  } catch (_) {
    // 临时目录可能已被系统清理
  }
  process.exit(code)
}

async function cdpReachable() {
  try {
    const res = await fetch('http://127.0.0.1:9222/json/version')
    return res.ok
  } catch (_) {
    return false
  }
}

const dev = npmCli
  ? spawn(process.execPath, [npmCli, 'run', 'dev'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
      windowsHide: true,
    })
  : spawn('npm', ['run', 'dev'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
      windowsHide: true,
      shell: true,
    })
children.add(dev)
dev.stdout.on('data', (d) => process.stdout.write(String(d)))
dev.stderr.on('data', (d) => process.stderr.write(String(d)))
dev.on('exit', (code) => {
  if (!finished && code) console.warn(`[runtime] vite exited with ${code}，继续探测 5173`)
})

function runRegression() {
  const child = spawn(process.execPath, [path.join(__dirname, 'runtime-regression.mjs')], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      XINGXING_CDP: 'http://127.0.0.1:9222',
      XINGXING_PAGE: '5173',
    },
    windowsHide: true,
  })
  children.add(child)
  child.on('close', (code) => stop(code == null ? 1 : code))
}

const timer = setTimeout(() => {
  console.error('[runtime] 超时：Electron 未在 120s 内完成运行时巡检')
  stop(1)
}, 120000)

waitOn({ resources: ['http://127.0.0.1:5173'], timeout: 30000 })
  .then(async () => {
    if (await cdpReachable()) {
      console.log('[runtime] 复用已运行的 Electron CDP 9222')
      runRegression()
      return
    }
    const env = {
      ...process.env,
      NODE_ENV: 'development',
      XINGXING_DATA_DIR: dataDir,
    }
    delete env.ELECTRON_RUN_AS_NODE
    const electron = spawn(electronPath, [root, '--disable-gpu', '--remote-debugging-port=9222'], {
      cwd: root,
      stdio: 'inherit',
      env,
      windowsHide: true,
    })
    children.add(electron)
    electron.on('close', (code) => {
      if (!finished) {
        console.error(`[runtime] Electron 提前退出：${code == null ? 1 : code}`)
        stop(code == null ? 1 : code)
      }
    })
    await waitOn({ resources: ['http-get://127.0.0.1:9222/json/version'], timeout: 30000 })
    // 给渲染层首屏 effect 与 CDP 页面注册留出稳定窗口
    await new Promise((r) => setTimeout(r, 1500))
    runRegression()
  })
  .catch((err) => {
    clearTimeout(timer)
    console.error('[runtime] 启动失败:', err.message)
    stop(1)
  })
