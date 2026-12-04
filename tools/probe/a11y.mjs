/*
 * 无障碍巡检：在真实 Electron 渲染层里注入 axe-core，对页面级状态跑 WCAG 2.1 A/AA 规则，
 * 并额外走一遍键盘 Tab 序，检查焦点不会掉出应用、不会落到 aria-hidden 里、每个落点都有名字。
 *
 * 与视觉基线分开：视觉基线管「长得对」，这里管「读得出、摸得到」——名字、角色、
 * 对比度、焦点顺序。serious / critical 一律判失败；moderate / minor 只打印，
 * 避免玻璃表面带来的个别提示把门卡死。incomplete（axe 无法判定的项）默认只打印，
 * 但已知由玻璃/图标叠层导致的 color-contrast 与 label-content-name-mismatch 之外，
 * 新出现的 serious/critical incomplete 仍判失败，防止新规则被静默吞掉。
 *
 * 覆盖：曲库、设置、搜索、队列、舞台、播放设置弹层、右键菜单、强制配色、
 * 放大对比度、桌面歌词（独立窗口，浅/深两套 token）。
 *
 * 入口：npm run test:a11y（scripts/visual-electron.cjs --a11y 负责起 Vite + Electron）
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..', '..')
const axeSource = fs.readFileSync(path.join(root, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8')
const BLOCKING = new Set(['serious', 'critical'])
// axe 对半透明玻璃叠壁纸无法算出确定对比度；这两类 incomplete 在 38 态里长期存在，
// 属于设计本身的测量盲区，只能靠视觉人工复核。其余规则的 incomplete 仍按阻断处理。
const INCOMPLETE_ALLOW = new Set(['color-contrast', 'label-content-name-mismatch'])
const RUN_ONLY = { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 每个 CDP target 一个连接：主窗口一个，桌面歌词窗另开一个。 */
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
    }
  })
  const send = (method, params) =>
    new Promise((r) => {
      const id = ++seq
      pending.set(id, r)
      ws.send(JSON.stringify({ id, method, params }))
    })
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    const exception = r.result?.exceptionDetails
    if (exception) {
      // CDP 不会把页面异常当成 Promise reject；不显式检查就会把 "axe is not defined"
      // 这类错误读成 undefined，最终变成 0 违规的假通过。
      const detail = exception.exception?.description || exception.text || '页面表达式抛错'
      throw new Error(`[a11y] Runtime.evaluate 失败：${detail.split('\n')[0]}`)
    }
    return r.result?.result?.value
  }
  return { ws, send, ev, ready: new Promise((r) => ws.addEventListener('open', r, { once: true })) }
}

/**
 * axe 只注入一次并不安全：Vite 依赖优化或首屏导航可能重载页面，注入的脚本会丢。
 * 每个状态审计前自检一次，缺了就重新注入；仍缺则硬失败，绝不把“没跑”读成“通过”。
 * @param {ReturnType<typeof connect>} client
 */
async function ensureAxe(client) {
  if (await client.ev('typeof axe !== "undefined"')) return
  await client.ev(axeSource)
  if (!(await client.ev('typeof axe !== "undefined"'))) {
    throw new Error('[a11y] axe-core 注入失败：页面重载后仍找不到 axe，审计结果不可信')
  }
}

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((t) => t.type === 'page' && String(t.url).includes('5173'))
if (!page) {
  console.error('[a11y] 找不到 5173 页面 target')
  process.exit(1)
}

const main = connect(page.webSocketDebuggerUrl)
const { send, ev } = main
await main.ready
await send('Page.bringToFront')
await ev('window.focus()')
await ensureAxe(main)

async function clickRect(rect) {
  if (!rect) return false
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: rect[0], y: rect[1], button: 'left', clickCount: 1 })
  }
  await sleep(500)
  return true
}

async function rectOf(sel) {
  return ev(`(() => {
    const e = document.querySelector('${sel}')
    if (!e) return null
    const b = e.getBoundingClientRect()
    return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)]
  })()`)
}

async function clickSel(sel) {
  return clickRect(await rectOf(sel))
}

async function clickNav(text) {
  const r = await ev(`(() => {
    const items = [...document.querySelectorAll('.side-nav .nav-item, .side-nav button')]
    const el = items.find(e => e.textContent.trim() === '${text}')
    if (!el) return null
    const b = el.getBoundingClientRect()
    return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)]
  })()`)
  return clickRect(r)
}

/** 在指定容器里按可见文字点一个按钮；用于弹层内部动作，避免坐标落到装饰层上。 */
async function clickTextIn(sel, text) {
  const ok = await ev(`(() => {
    const root = document.querySelector('${sel}')
    if (!root) return false
    const el = [...root.querySelectorAll('button, [role=button]')].find(e => e.textContent.trim().includes('${text}'))
    if (!el) return false
    el.click()
    return true
  })()`)
  await sleep(500)
  return ok
}

async function rightClickSel(sel) {
  const r = await rectOf(sel)
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', {
      type,
      x: r[0],
      y: r[1],
      button: 'right',
      buttons: type === 'mousePressed' ? 2 : 0,
      clickCount: 1,
    })
  }
  await sleep(700)
  return true
}

async function pressEscape() {
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  }
  await sleep(400)
}

async function waitFor(sel, ms = 6000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await ev(`!!document.querySelector('${sel}')`)) return true
    await sleep(200)
  }
  return false
}

async function runSearch(keyword) {
  const ok = await ev(`(() => {
    const form = document.querySelector('.global-search')
    const input = form?.querySelector('input')
    if (!form || !input) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter.call(input, ${JSON.stringify(keyword)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    form.requestSubmit()
    return true
  })()`)
  if (!ok) throw new Error('找不到全局搜索框')
  await sleep(700)
  const t0 = Date.now()
  while (Date.now() - t0 < 20000) {
    if (await ev(`!document.querySelector('.global-search')?.getAttribute('aria-busy')`)) break
    await sleep(250)
  }
  await waitFor('.content-head', 5000)
}

async function hasCurrentTrack() {
  return ev(`(() => {
    const title = document.querySelector('.bar-title')?.textContent?.trim() || ''
    return !!title && !title.includes('未播放') && !!document.querySelector('.bar-cover-btn')
  })()`)
}

async function ensureCurrentTrack() {
  if (await hasCurrentTrack()) return true
  const clicked = await ev(`(() => {
    const row = document.querySelector('.track-row')
    if (!row) return false
    row.click()
    return true
  })()`)
  if (!clicked) return false
  const t0 = Date.now()
  while (Date.now() - t0 < 6000) {
    if (await hasCurrentTrack()) return true
    await sleep(200)
  }
  return false
}

async function openStage() {
  if (!(await ensureCurrentTrack())) throw new Error('没有可播放曲目，无法巡检舞台')
  if (await ev('!!document.querySelector(".stage-sheet")')) return true
  await clickSel('.bar-cover-btn')
  return waitFor('.stage-sheet', 5000)
}

/**
 * 单次审计：只回传可序列化的摘要素，避免 axe 结果里的循环引用。
 *
 * skipContrast 只给桌面歌词窗用：那个窗口是透明叠在用户壁纸上的，DOM 里没有可判定的
 * 背景色，axe 会拿白色兜底，于是深色主题的浅色歌词必然被判成对比度不足——这是量具
 * 看不见背景导致的假阳性，不是真的看不清。该窗的可读性由「描边 + 投影」保证，
 * 其它规则（名字、角色、结构）照常执行。
 */
async function auditOn(client, label, skipContrast = false) {
  // 页面可能在上一个状态后重载；审计前先确认 axe 还在，缺了就重注入。
  await ensureAxe(client)
  const raw = await client.ev(`axe.run(document, {
    runOnly: ${JSON.stringify(RUN_ONLY)},
    resultTypes: ['violations', 'incomplete'],
    rules: ${JSON.stringify(skipContrast ? { 'color-contrast': { enabled: false } } : {})},
  }).then(r => ({
    violations: r.violations.map(v => ({
      id: v.id,
      impact: v.impact || 'minor',
      nodes: v.nodes.length,
      targets: v.nodes.slice(0, 3).map(n => n.target.join(' ')),
    })),
    incomplete: r.incomplete.map(v => ({
      id: v.id,
      impact: v.impact || '',
      nodes: v.nodes.length,
    })),
  }))`)
  const found = Array.isArray(raw?.violations) ? raw.violations : []
  const incomplete = Array.isArray(raw?.incomplete) ? raw.incomplete : []
  const blockingItems = found.filter((v) => BLOCKING.has(v.impact))
  const blockingIncomplete = incomplete.filter((v) => BLOCKING.has(v.impact) && !INCOMPLETE_ALLOW.has(v.id))
  console.log(
    `[a11y] ${label}: ${blockingItems.length || blockingIncomplete.length ? 'FAIL' : 'ok'}（${found.length} 条违规，其中阻断 ${blockingItems.length}；待人工判定 ${incomplete.length}，其中阻断 ${blockingIncomplete.length}）`,
  )
  for (const v of found) {
    console.log(`  - ${v.impact.padEnd(8)} ${v.id} ×${v.nodes}  ${v.targets.join(' | ')}`)
  }
  for (const v of incomplete) {
    const blocked = BLOCKING.has(v.impact) && !INCOMPLETE_ALLOW.has(v.id)
    console.log(
      `  ? ${String(v.impact).padEnd(8)} ${v.id} ×${v.nodes}（${blocked ? '阻断' : '需人工判定'}，不计入通过）`,
    )
  }
  return [...blockingItems, ...blockingIncomplete]
}

const blocking = []
const state = (label, found) => blocking.push(...found.map((v) => ({ ...v, state: label })))
const audit = (label) => auditOn(main, label)

/**
 * 键盘动线：连续 Tab 看焦点落点。要求落在应用外壳内、不落进 aria-hidden 子树、
 * 且每个落点都有可朗读的名字（文本 / aria-label / title / placeholder）。
 *
 * 外壳有两个合法根：`.app` 主体，以及 `.titlebar-controls`。窗口按钮必须挂在 `.app`
 * 外面（舞台页是全屏 fixed 层，放进 .titlebar 会被拖拽热区排除出命中测试），但它们仍是
 * 真实的键盘可达控件，所以按“独立外壳区”接受，而不是整段白名单掉——落进 body、
 * aria-hidden 子树或无名控件的失败仍会照常报出来。
 */
async function checkFocusOrder(label, steps = 18) {
  await ev(`(() => { document.activeElement?.blur?.(); return true })()`)
  const stops = []
  for (let i = 0; i < steps; i++) {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    }
    await sleep(110)
    stops.push(
      await ev(`(() => {
        const a = document.activeElement
        if (!a || a === document.body) return { tag: 'BODY', name: '', inApp: false, hidden: false }
        const name = (a.getAttribute('aria-label') || a.textContent || a.getAttribute('title') || a.getAttribute('placeholder') || '').trim().slice(0, 40)
        return {
          tag: a.tagName,
          name,
          inApp: !!(a.closest('.app') || a.closest('.titlebar-controls')),
          hidden: !!a.closest('[aria-hidden="true"]'),
        }
      })()`),
    )
  }
  const bad = stops.filter((s) => !s.inApp || s.hidden || (!s.name && s.tag !== 'BODY'))
  console.log(
    `[a11y] ${label}: ${bad.length ? 'FAIL' : 'ok'}（${stops.length} 个 Tab 落点，异常 ${bad.length}）`,
  )
  for (const s of bad)
    console.log(
      `  - ${s.tag} ${s.hidden ? '[aria-hidden]' : ''} ${s.inApp ? '' : '[掉出应用外壳]'} ${s.name || '(无名)'}`,
    )
  return bad
}

console.log('nav library =', await clickNav('本地曲库'))
await sleep(1200)
await waitFor('.side-nav')
state('library', await audit('library'))

const focusBad = await checkFocusOrder('keyboard-order')
state(
  'keyboard-order',
  focusBad.map((s) => ({ id: 'focus-stop', impact: 'serious', nodes: 1, targets: [s.name || s.tag] })),
)

// 快捷键弹窗：默认 Shift+/ 打开，整块是 kbd 表格，键盘语义与普通按钮不同。
for (const type of ['keyDown', 'keyUp']) {
  await send('Input.dispatchKeyEvent', {
    type,
    key: '/',
    code: 'Slash',
    windowsVirtualKeyCode: 191,
    nativeVirtualKeyCode: 191,
    modifiers: 8,
  })
}
if (!(await waitFor('.shortcuts-modal', 4000))) throw new Error('快捷键弹窗没有展开')
await sleep(500)
state('shortcuts', await audit('shortcuts'))
await pressEscape()
await sleep(500)

console.log('nav settings =', await clickNav('设置'))
await sleep(900)
await waitFor('.settings-list', 5000)
state('settings', await audit('settings'))

await runSearch('Smoke Tone')
await sleep(900)
state('search', await audit('search'))

console.log('nav queue =', await clickNav('播放队列'))
await sleep(900)
await waitFor('.content-head', 5000)
state('queue', await audit('queue'))

// 在线音源页：三个来源各自有入口卡/场景卡/电台等不同结构，曲库与搜索的结论不能替代。
for (const [label, navText] of [
  ['lx-source', '落雪聚合'],
  ['qq-source', 'QQ 音乐'],
  ['qishui-source', '汽水音乐'],
]) {
  console.log(`nav ${label} =`, await clickNav(navText))
  await sleep(1200)
  await waitFor('.content-head, .discover-area', 8000)
  state(label, await audit(label))
}

// 右键菜单：portal 到 body 的浮层，必须先有 current track 才有完整菜单项。
console.log('nav library (context menu) =', await clickNav('本地曲库'))
await sleep(900)
if (!(await ensureCurrentTrack())) throw new Error('没有可播放曲目，无法巡检右键菜单')
await rightClickSel('.track-row')
if (!(await waitFor('.ctx-menu', 4000))) throw new Error('右键菜单没有展开')
state('context-menu', await audit('context-menu'))

// 右键 → 加入歌单 → 新建歌单：两层弹层嵌套，焦点与遮罩必须各自正确。
if (!(await clickTextIn('.ctx-menu', '加入歌单'))) throw new Error('右键菜单里没有「加入歌单」')
if (!(await waitFor('.pl-dialog[aria-label="加入歌单"]', 4000))) throw new Error('加入歌单弹层没有展开')
await sleep(500)
state('add-playlist', await audit('add-playlist'))
if (!(await clickTextIn('.pl-dialog[aria-label="加入歌单"]', '新建歌单')))
  throw new Error('没有「新建歌单」入口')
if (!(await waitFor('.pl-dialog[aria-label="新建歌单"]', 4000))) throw new Error('新建歌单弹层没有展开')
await sleep(500)
state('create-playlist', await audit('create-playlist'))
await ev(`document.querySelector('.pl-dialog[aria-label="新建歌单"] .modal-close')?.click()`)
await sleep(400)
await ev(`document.querySelector('.pl-dialog[aria-label="加入歌单"] .modal-close')?.click()`)
await sleep(500)

// 播放设置弹层：滑杆、分段胶囊与开关都在这里，是表单语义最密集的一层。
const popoverOpen = await clickSel('.bar-icon-btn[aria-label="播放设置"]')
if (!popoverOpen || !(await waitFor('.player-settings-pop', 4000))) throw new Error('播放设置弹层没有展开')
await sleep(700)
state('player-settings', await audit('player-settings'))
// 弹层是独立 modal，Escape 不负责关闭，走它自己的关闭键。
await ev(`document.querySelector('.player-settings-pop .modal-close')?.click()`)
await sleep(600)

// 舞台：整页换了一套文字层与控件，曲库的结论不能直接套过来。
if (!(await openStage())) throw new Error('无法展开舞台，不能巡检 stage')
await sleep(1400)
state('stage', await audit('stage'))
await ev(
  `(() => { const b = [...document.querySelectorAll('.stage-sheet button')].find(e => e.textContent.includes('收起')); b?.click(); return !!b })()`,
)
await sleep(1200)

// 强制配色：Windows 高对比度下所有玻璃表面都会退成系统色，名字与轮廓必须仍在。
console.log('nav library (forced colors) =', await clickNav('本地曲库'))
await sleep(900)
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'forced-colors', value: 'active' }],
})
await sleep(700)
state('forced-colors', await audit('forced-colors'))
await send('Emulation.setEmulatedMedia', { features: [] })

// 放大对比度偏好：文字与描边被加强，不能出现互相吃掉的边框。
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-contrast', value: 'more' }],
})
await sleep(700)
state('contrast-more', await audit('contrast-more'))
await send('Emulation.setEmulatedMedia', { features: [] })

// 桌面歌词是独立 BrowserWindow，主窗口的 axe 注入照不到它，单独连一次。
const lyricsOpened = await ev('window.electronAPI?.lyrics?.open?.()')
if (lyricsOpened) {
  let target = null
  for (let i = 0; i < 40; i++) {
    target = (await (await fetch('http://127.0.0.1:9222/json/list')).json()).find(
      (t) => t.type === 'page' && String(t.url).includes('desktop-lyrics.html'),
    )
    if (target) break
    await sleep(250)
  }
  if (!target) throw new Error('歌词窗已请求打开，但 CDP 找不到 desktop-lyrics.html')
  const lyrics = connect(target.webSocketDebuggerUrl)
  await lyrics.ready
  await ensureAxe(lyrics)
  const lines = [
    { text: '夜色落在玻璃上', time: 0, end: 5 },
    { text: '让光慢慢流过去', trans: 'Let the light drift by', time: 5, end: 10 },
    { text: '把星星留在掌心', time: 10, end: 15 },
  ]
  for (const theme of ['light', 'dark']) {
    await ev(
      `window.electronAPI?.lyrics?.update?.(${JSON.stringify({ title: 'Smoke Tone', theme, playing: false, index: 1, offset: 0, lines })})`,
    )
    await sleep(700)
    state(`lyrics-${theme}`, await auditOn(lyrics, `lyrics-${theme}`, true))
  }
  lyrics.ws.close()
  await ev('window.electronAPI?.lyrics?.close?.()')
  await sleep(400)
} else {
  console.log('[a11y] 歌词窗未打开，跳过 lyrics 巡检')
}

main.ws.close()

if (blocking.length) {
  console.error(`[a11y] 失败：${blocking.length} 条 serious/critical 违规`)
  for (const v of blocking)
    console.error(`  - ${v.state}: ${v.impact} ${v.id} ×${v.nodes}  ${v.targets?.join(' | ') || ''}`)
  process.exit(1)
}
console.log('[a11y] 通过：无 serious/critical 违规')
