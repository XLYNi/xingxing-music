/*
 * 视觉基线编排：启动 Vite（5173）→ 启动真实 Electron（CDP 9222）→ 用隔离数据目录
 * 种一首 Smoke Tone → 跑 tools/probe/baseline.mjs 的页面级状态（含极端视口与可读性偏好）。
 *
 * 与 test:runtime 分开：运行时回归只断言 console，视觉脚本要落盘截图并断言
 * stage/disc 真的展开、深色三屏能拍到。产物默认在 _probe/baseline（gitignore）。
 */
const { spawn, spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const waitOn = require('wait-on')
const electronPath = require('electron')

const root = path.join(__dirname, '..')
const outDir = process.env.XINGXING_VISUAL_OUT || path.join('_probe', 'baseline')
const updateBaseline = process.argv.includes('--update')
// --a11y：同一套 Electron 起法，只换探针（axe 巡检不做像素比对）。
const a11yMode = process.argv.includes('--a11y')
// --styles：computed-style 指纹探针，给 CSS 迁域做逐属性裁决，不做像素比对。
const stylesMode = process.argv.includes('--styles')
const dataDir = path.join(os.tmpdir(), `xingxing-visual-data-${process.pid}`)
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
    // 子进程可能已退出；收尾不因 kill 失败改变视觉结果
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
  if (!finished && code) console.warn(`[visual] vite exited with ${code}，继续探测 5173`)
})

function runBaseline() {
  const probe = a11yMode
    ? 'tools/probe/a11y.mjs'
    : stylesMode
      ? 'tools/probe/computed-style.mjs'
      : 'tools/probe/baseline.mjs'
  const child = spawn(process.execPath, [path.join(root, probe), outDir], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env },
    windowsHide: true,
  })
  children.add(child)
  child.on('close', (code) => {
    if (code) return stop(code == null ? 1 : code)
    // axe 巡检自己判定成败，没有基线要比。
    if (a11yMode || stylesMode) return stop(0)
    // 截图只是本次结果；和版本库里的指纹基线比对后，才决定视觉门是否通过。
    const args = [path.join(root, 'tools/probe/compare-visual.mjs'), outDir]
    if (updateBaseline) args.push('--update')
    for (const flag of ['--approve', '--allow-dirty']) {
      if (process.argv.includes(flag)) args.push(flag)
    }
    const compare = spawn(process.execPath, args, {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env },
      windowsHide: true,
    })
    children.add(compare)
    compare.on('close', (compareCode) => stop(compareCode == null ? 1 : compareCode))
  })
}

const timer = setTimeout(() => {
  console.error('[visual] 超时：Electron 未在 300s 内完成视觉巡检')
  stop(1)
}, 300000)

waitOn({ resources: ['http://127.0.0.1:5173'], timeout: 30000 })
  .then(async () => {
    if (await cdpReachable()) {
      console.log('[visual] 复用已运行的 Electron CDP 9222')
      runBaseline()
      return
    }
    const env = {
      ...process.env,
      NODE_ENV: 'development',
      XINGXING_DATA_DIR: dataDir,
      XINGXING_FIXTURE: '1',
    }
    delete env.ELECTRON_RUN_AS_NODE
    const electron = spawn(
      electronPath,
      [
        root,
        '--disable-gpu',
        // 固定 sRGB 与灰度字体栅格：Windows 的 ClearType 次像素抗锯齿会随
        // 文本落点产生彩色边缘，跨次巡检能差出几十的块级差值。视觉门只比像素，
        // 用确定性栅格比“更漂亮但漂移”的渲染更有价值。
        '--force-color-profile=srgb',
        '--disable-lcd-text',
        // 视觉巡检窗口可能被 IDE/浏览器遮住；Chromium 默认会节流被遮挡窗口的
        // rAF，播放设置弹层的退场动画会卡在第一帧，遮罩一直吃掉后续点击。
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--remote-debugging-port=9222',
      ],
      {
        cwd: root,
        stdio: 'inherit',
        env,
        windowsHide: true,
      },
    )
    children.add(electron)
    electron.on('close', (code) => {
      if (!finished) {
        console.error(`[visual] Electron 提前退出：${code == null ? 1 : code}`)
        stop(code == null ? 1 : code)
      }
    })
    await waitOn({ resources: ['http-get://127.0.0.1:9222/json/version'], timeout: 30000 })
    // 给渲染层首屏 effect 与 CDP 页面注册留出稳定窗口
    await new Promise((r) => setTimeout(r, 1500))
    runBaseline()
  })
  .catch((err) => {
    clearTimeout(timer)
    console.error('[visual] 启动失败:', err.message)
    stop(1)
  })
