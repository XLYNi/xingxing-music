/*
 * 运行时回归入口：先刷新渲染层，再跑只读的 11 页 console 巡检。
 * `npm run test:runtime` 会经 scripts/runtime-electron.cjs 自启 Vite 与 Electron；
 * 直接运行本文件时才需要手工准备 5173 与 9222。不放进 `npm test`，因为纯 Node
 * 单测环境没有 Electron，避免把“检查环境缺失”误报成产品失败。
 */
import { spawnSync } from 'node:child_process'

const CDP = process.env.XINGXING_CDP || 'http://127.0.0.1:9222'
const PAGE_MATCH = process.env.XINGXING_PAGE || '5173'

async function reloadRenderer() {
  let targets
  try {
    targets = await fetch(`${CDP}/json/list`).then((r) => r.json())
  } catch (err) {
    console.error(`无法连接 CDP：${CDP}`)
    console.error('请先启动：npm run dev，以及带 --remote-debugging-port=9222 的 Electron。')
    console.error(String(err?.message || err))
    process.exit(1)
  }
  const page = targets.find((t) => t.type === 'page' && String(t.url).includes(PAGE_MATCH))
  if (!page) {
    console.error(`CDP 中找不到包含 ${PAGE_MATCH} 的页面`)
    process.exit(1)
  }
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
  await send('Page.enable')
  await send('Page.reload', { ignoreCache: true })
  // 等 Vite 重新注入入口、首屏 effect 跑完；比死等固定毫秒更稳的是轮询 document.readyState。
  for (let i = 0; i < 100; i += 1) {
    await new Promise((r) => setTimeout(r, 100))
    const state = await send('Runtime.evaluate', {
      expression: 'document.readyState',
      returnByValue: true,
    })
    if (state.result?.result?.value === 'complete') break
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
console.log('运行时巡检通过：11 页 0 条 console error/warning/exception')
