/* 运行态审计：遍历各页并收集 console.error / warning / 未捕获异常。只做只读巡检，不改应用状态（不播放、不删任何东西）。 */
const CDP = process.env.XINGXING_CDP || 'http://127.0.0.1:9222'
const PAGE_MATCH = process.env.XINGXING_PAGE || '5173'
const TARGET_TIMEOUT_MS = 15000

// 刷新渲染层后旧 target 会先被撤掉、新 target 稍后才注册，单次取样直接读
// webSocketDebuggerUrl 会抛 TypeError 掩盖真实原因；轮询到超时再给出可读的诊断。
async function waitForPage() {
  const deadline = Date.now() + TARGET_TIMEOUT_MS
  let seen = []
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`${CDP}/json/list`)).json()
      seen = list.map((t) => `${t.type}:${t.url}`)
      const page = list.find((t) => t.type === 'page' && String(t.url).includes(PAGE_MATCH))
      if (page?.webSocketDebuggerUrl) return page
    } catch (err) {
      seen = ['CDP 不可达：' + String(err?.message || err)]
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  console.error(`CDP ${CDP} 中找不到包含 ${PAGE_MATCH} 的可调试页面（等待 ${TARGET_TIMEOUT_MS}ms）`)
  console.error('最后看到的 targets：')
  for (const line of seen) console.error('  ' + line)
  process.exit(1)
}

const page = await waitForPage()
const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
const pending = new Map()
const events = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  }
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
    events.push(
      m.params.type.toUpperCase() +
        ' ' +
        m.params.args.map((a) => a.value ?? a.description ?? a.type).join(' | '),
    )
  }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails
    events.push('EXCEPTION ' + (d.exception?.description || d.text || '').slice(0, 500))
  }
  if (m.method === 'Log.entryAdded' && ['error', 'warning'].includes(m.params.entry.level)) {
    events.push('LOG_' + m.params.entry.level.toUpperCase() + ' ' + String(m.params.entry.text).slice(0, 300))
  }
})
const send = (method, params) =>
  new Promise((r) => {
    const id = ++seq
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method, params }))
  })
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
await send('Runtime.enable')
await send('Log.enable')
const ev = async (x) =>
  (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result
    ?.value
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const navItems = await ev(
  `[...document.querySelectorAll('.side-nav .nav-item')].map(e => e.textContent.trim())`,
)
console.log('nav items:', navItems.join(' / '))

for (const name of navItems) {
  const before = events.length
  const r = await ev(`(() => {
    const items = [...document.querySelectorAll('.side-nav .nav-item')]
    const el = items.find(e => e.textContent.trim() === ${JSON.stringify(name)})
    if (!el) return null
    const b = el.getBoundingClientRect(); return [Math.round(b.left + b.width/2), Math.round(b.top + b.height/2)]
  })()`)
  if (r) {
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 })
  }
  await sleep(2600)
  const added = events.slice(before)
  console.log(`--- ${name}: ${added.length} new`)
  added.slice(0, 8).forEach((x) => console.log('   ' + x))
}

console.log('\n=== TOTAL EVENTS ===')
console.log(events.length)
const uniq = [...new Set(events)]
console.log('=== UNIQUE (' + uniq.length + ') ===')
uniq.slice(0, 40).forEach((x) => console.log('- ' + x))
ws.close()
