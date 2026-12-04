/*
 * 运行时回归入口：先刷新渲染层，再跑只读的 11 页 console 巡检。
 * `npm run test:runtime` 会经 scripts/runtime-electron.cjs 自启 Vite 与 Electron；
 * 直接运行本文件时才需要手工准备 5173 与 9222。不放进 `npm test`，因为纯 Node
 * 单测环境没有 Electron，避免把“检查环境缺失”误报成产品失败。
 */
import { spawnSync } from 'node:child_process'

const CDP = process.env.XINGXING_CDP || 'http://127.0.0.1:9222'
const PAGE_MATCH = process.env.XINGXING_PAGE || '5173'

const TARGET_TIMEOUT_MS = 30000
const READY_TIMEOUT_MS = 30000

/**
 * 轮询 CDP 目标直到渲染层页面注册完成。Electron 首屏导航提交前 target 尚未出现，
 * 单次取样就判失败会把启动竞态误报成“找不到页面”。
 */
async function waitForPage() {
  const deadline = Date.now() + TARGET_TIMEOUT_MS
  let seen = []
  while (Date.now() < deadline) {
    try {
      const targets = await fetch(`${CDP}/json/list`).then((r) => r.json())
      seen = targets.map((t) => `${t.type}:${t.url}`)
      const page = targets.find((t) => t.type === 'page' && String(t.url).includes(PAGE_MATCH))
      if (page?.webSocketDebuggerUrl) return page
    } catch (err) {
      seen = ['CDP 不可达：' + String(err?.message || err)]
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  console.error(`CDP 中找不到包含 ${PAGE_MATCH} 的页面（等待 ${TARGET_TIMEOUT_MS}ms）`)
  console.error('请先启动：npm run dev，以及带 --remote-debugging-port=9222 的 Electron。')
  for (const line of seen) console.error('  target ' + line)
  process.exit(1)
}

async function reloadRenderer() {
  const page = await waitForPage()
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', (event) => {
    try {
      const msg = JSON.parse(event.data)
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg)
        pending.delete(msg.id)
      }
    } catch {}
  })
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++seq
      pending.set(id, resolve)
      ws.send(JSON.stringify({ id, method, params }))
    })
  /** 轮询到 document.readyState === 'complete'；超时返回 false。 */
  const waitReady = async (/** @type {string} */ phase) => {
    const deadline = Date.now() + READY_TIMEOUT_MS
    while (Date.now() < deadline) {
      const state = await send('Runtime.evaluate', {
        expression: 'document.readyState',
        returnByValue: true,
      })
      if (state.result?.result?.value === 'complete') return true
      await new Promise((r) => setTimeout(r, 100))
    }
    console.error(`等待渲染层${phase}完成超时（${READY_TIMEOUT_MS}ms 内 readyState 未到 complete）`)
    return false
  }

  await send('Page.enable')
  // 首屏还在加载时直接 reload 会打断进行中的导航（ERR_ABORTED -3）：主进程把 -3 当
  // “连不上开发服务器”，一跳 data: 错误页，URL 里就没有 5173 了，随后的 audit 必然取不到
  // target。刷新前后都先等 readyState=complete，别让自己制造的导航中断污染巡检。
  if (!(await waitReady('首屏'))) {
    ws.close()
    process.exit(1)
  }
  await send('Page.reload', { ignoreCache: true })
  if (!(await waitReady('刷新后'))) {
    ws.close()
    process.exit(1)
  }
  await new Promise((r) => setTimeout(r, 1200))
  ws.close()
}

await reloadRenderer()
const run = spawnSync(process.execPath, ['tools/probe/audit.mjs'], {
  cwd: process.cwd(),
  encoding: 'utf8',
  env: process.env,
  timeout: 180000,
})
process.stdout.write(run.stdout || '')
process.stderr.write(run.stderr || '')
if (run.status !== 0) {
  console.error(`audit.mjs 退出码 ${run.status}`)
  process.exit(run.status || 1)
}
const match = String(run.stdout || '').match(/===\s*TOTAL EVENTS\s*===\s*(\d+)/)
if (!match) {
  console.error('未能从 audit.mjs 输出中解析 TOTAL EVENTS')
  process.exit(1)
}
const total = Number(match[1])
if (total !== 0) {
  console.error(`运行时巡检发现 ${total} 条 console error/warning/exception`)
  process.exit(1)
}
console.log('运行时巡检通过：11 页 0 条 console error/warning/exception，导航、内容与错误边界断言通过')
