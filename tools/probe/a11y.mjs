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
import { connect, ensureAxe, sleep, createPageActions } from './a11y-helpers.mjs'
import { auditWorstCaseContrast } from './a11y-contrast.mjs'

const BLOCKING = new Set(['serious', 'critical'])
// axe 对半透明玻璃叠壁纸无法算出确定对比度，所以 color-contrast 的 incomplete 不再靠人眼看：
// 同一状态下再按真实像素算一遍（a11y-contrast.mjs）：功能层低于 AA 即阻断；
// 内容层无底色、文字直接压壁纸，按设计只记台账——要达标得先做视觉改版，不在质量门里偷跑。
// label-content-name-mismatch 曾经也在豁免里，但它的成因是字形按钮的文本节点，属于可修项，现已修掉。
const INCOMPLETE_ALLOW = new Set(['color-contrast'])
const RUN_ONLY = { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }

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

const {
  clickSel,
  clickNav,
  clickTextIn,
  rightClickSel,
  pressEscape,
  waitFor,
  runSearch,
  ensureCurrentTrack,
  openStage,
} = createPageActions(main)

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
  // 玻璃叠壁纸的对比度由这里接盘：axe 判不了的，按真实像素算到底。
  // fails 是「低于可读下限」的阻断项；warns 是没到 AA 但可读的台账。
  const contrast = skipContrast ? { fails: [], warns: [] } : await auditWorstCaseContrast(client)
  const contrastFails = contrast.fails
  const contrastWarns = contrast.warns
  const blockingItems = found.filter((v) => BLOCKING.has(v.impact))
  const blockingIncomplete = incomplete.filter((v) => BLOCKING.has(v.impact) && !INCOMPLETE_ALLOW.has(v.id))
  const contrastItem =
    contrastFails.length > 0
      ? [
          {
            id: 'contrast-unreadable',
            impact: 'serious',
            nodes: contrastFails.length,
            targets: contrastFails
              .slice(0, 3)
              .map((f) => `${f.selector} "${f.text}" ${f.ratio}:1/AA ${f.aa}`),
          },
        ]
      : []
  console.log(
    `[a11y] ${label}: ${
      blockingItems.length || blockingIncomplete.length || contrastItem.length ? 'FAIL' : 'ok'
    }（${found.length} 条违规，其中阻断 ${blockingItems.length}；待人工判定 ${incomplete.length}，其中阻断 ${blockingIncomplete.length}；不可读 ${contrastFails.length}；未达 AA 台账 ${contrastWarns.length}）`,
  )
  for (const v of found) {
    console.log(`  - ${v.impact.padEnd(8)} ${v.id} ×${v.nodes}  ${v.targets.join(' | ')}`)
  }
  for (const f of contrastFails.slice(0, 6)) {
    console.log(`  ! ${f.ratio}:1 < AA ${f.aa}  ${f.selector} "${f.text}"  色 ${f.color}`)
  }
  for (const f of contrastWarns) {
    console.log(`  ~ ${f.ratio}:1 未达 AA ${f.aa}  ${f.selector} "${f.text}"  色 ${f.color}`)
  }
  for (const v of incomplete) {
    const blocked = BLOCKING.has(v.impact) && !INCOMPLETE_ALLOW.has(v.id)
    console.log(
      `  ? ${String(v.impact).padEnd(8)} ${v.id} ×${v.nodes}（${blocked ? '阻断' : '需人工判定'}，不计入通过）`,
    )
  }
  return [...blockingItems, ...blockingIncomplete, ...contrastItem]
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

/*
 * 输入联想下拉：挂在 body 上的浮层，只在"正在输入"时存在，搜索页的结论替代不了它。
 * 这里靠 CDP 插入真实文本触发 React 的 onChange；即使四个音源全部超时，
 * 末行「搜索当前词」也一定在，所以下拉必然展开，不依赖外网。
 */
await ev(`(() => { const el = document.querySelector('.global-search input'); el?.focus(); return !!el })()`)
await send('Input.insertText', { text: '星星' })
await sleep(1400)
if (await waitFor('.gs-suggest', 4000)) {
  state('search-suggest', await audit('search-suggest'))
} else {
  console.log('[a11y] 联想下拉没有展开，跳过 search-suggest')
}
await ev(`document.querySelector('.gs-clear')?.click()`)
await sleep(400)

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
// 右键点位取列表行本身：菜单锚在指针处，用行中心才能钉住不变量；
// 命中层是行内绝对定位元素，尺寸随边框/内边距浮动，拿它当锚点等于把像素基线绑在实现细节上。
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
// 强制配色下作者色被 UA 在绘制期整体替换：计算样式里仍是 rgb(255,255,255) 的白字，
// 画到屏上是黑字白底，像素采样反而会报出 1:1 的假失败。该态只查名字、角色、结构，
// 对比度交给系统调色板自己保证。
state('forced-colors', await auditOn(main, 'forced-colors', true))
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
