/*
 * Electron 冒烟：启动 Vite（5173）→ 启动真实主进程 → 检查渲染根、preload 桥、
 * 音频出口、系统托盘、本地 WAV 播放，再从本地曲库双击夹具曲目验证真实点歌链路，
 * 最后验证关窗收进托盘与托盘菜单显隐；全部就绪才退出。CI 与本地都可跑。
 */
const { spawn, spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const waitOn = require('wait-on')
const electronPath = require('electron')

const root = path.join(__dirname, '..')
const smokeDataDir = path.join(os.tmpdir(), `xingxing-smoke-data-${process.pid}`)
fs.mkdirSync(smokeDataDir, { recursive: true })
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
    // 子进程可能已退出；冒烟收尾不因 kill 失败而改变结果
  }
}

function stop(code) {
  if (finished) return
  finished = true
  for (const child of children) killTree(child)
  try {
    fs.rmSync(smokeDataDir, { recursive: true, force: true })
  } catch (_) {
    // 临时目录可能已被系统清理；收尾失败不影响冒烟结果
  }
  process.exit(code)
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
  // 5173 已有 dev server 时新进程会因 strictPort 退出；只要端口在，仍可继续冒烟。
  if (!finished && code) console.warn(`[smoke] vite exited with ${code}，继续探测 5173`)
})

const timer = setTimeout(() => {
  console.error('[smoke] 超时：Electron 未在 45s 内完成窗口加载')
  stop(1)
}, 45000)

waitOn({ resources: ['http://127.0.0.1:5173'], timeout: 30000 })
  .then(() => {
    const env = {
      ...process.env,
      NODE_ENV: 'development',
      XINGXING_SMOKE: '1',
      XINGXING_DATA_DIR: smokeDataDir,
    }
    delete env.ELECTRON_RUN_AS_NODE
    /*
     * 冒烟用 dispatchEvent 合成 dblclick，Chromium 不把它算作用户手势，
     * audio.play() 会被自动播放策略拒绝（NotAllowedError），应用回滚后
     * 表现为 paused=true、src=''、播放栏仍是「尚未播放」。
     * 只在冒烟进程里放宽该策略，不影响打包后的真实客户端。
     */
    const child = spawn(
      electronPath,
      [root, '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
      {
        cwd: root,
        stdio: 'inherit',
        env,
        windowsHide: true,
      },
    )
    children.add(child)
    child.on('close', (code) => {
      clearTimeout(timer)
      stop(code == null ? 1 : code)
    })
  })
  .catch((err) => {
    clearTimeout(timer)
    console.error('[smoke] 等待 Vite 失败:', err.message)
    stop(1)
  })
