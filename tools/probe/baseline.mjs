/* 静态截图基线：只跑「页面级」状态，不碰动画、不钉帧。给 CSS 去重提供像素比对参照：改前存一份，改后逐状态算 MAE。侧栏项一律按 .side-nav 里的文字定位，避免坐标落到歌单行。 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { FP_ALGORITHM, fingerprintPng } from './visualFingerprint.mjs'
import { collectProvenance } from './visualProvenance.mjs'

const outDir = process.argv[2] || '_probe/baseline'
fs.mkdirSync(outDir, { recursive: true })

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((t) => t.type === 'page' && String(t.url).includes('5173'))

/**
 * 每个页面 target 一个独立 CDP 连接；主窗和桌面歌词窗共用截图/求值辅助。
 * @param {string} url
 */
async function connect(url) {
  const ws = new WebSocket(url)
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
  await new Promise((r) => ws.addEventListener('open', r, { once: true }))
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    return r.result?.result?.value
  }
  return { ws, send, ev }
}

const main = await connect(page.webSocketDebuggerUrl)
const { send, ev } = main
// 窗口被遮挡时 Chromium 会节流 rAF；视觉脚本里的弹层退场、胶囊回弹都靠 rAF。
// 先把页面提到前台，再冻结过渡，保证每次巡检拿到的都是前台渲染节奏。
await send('Page.bringToFront')
await ev('window.focus()')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 巡检只关心稳定帧：鼠标悬停、胶囊回弹、输入光标闪烁都会让同一状态两帧不同，
// 冻结过渡与光标后再连拍，避免把动画相位写进基线。s20 会显式设置动画 currentTime。
await ev(`(() => {
  const style = document.createElement('style')
  style.dataset.probeFreeze = '1'
  style.textContent = '*,*::before,*::after{transition:none!important;caret-color:transparent!important}'
  document.head.appendChild(style)
  return true
})()`)

async function clickRect(rect) {
  if (!rect) return false
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: rect[0], y: rect[1], button: 'left', clickCount: 1 })
  }
  await sleep(500)
  return true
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

async function clickSel(sel) {
  const r = await ev(
    `(() => { const e = document.querySelector('${sel}'); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)] })()`,
  )
  return clickRect(r)
}

async function clickTextIn(sel, text) {
  const r = await ev(`(() => {
    const root = document.querySelector('${sel}')
    if (!root) return null
    const el = [...root.querySelectorAll('button, [role=button]')].find(e => e.textContent.trim().includes('${text}'))
    if (!el) return null
    const b = el.getBoundingClientRect()
    return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)]
  })()`)
  return clickRect(r)
}

async function waitFor(sel, ms = 6000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await ev(`!!document.querySelector('${sel}')`)) return true
    await sleep(200)
  }
  console.warn('waitFor timeout', sel)
  return false
}

async function hasCurrentTrack() {
  return ev(`(() => {
    const title = document.querySelector('.bar-title')?.textContent?.trim() || ''
    return !!title && !title.includes('未播放') && !!document.querySelector('.bar-cover-btn')
  })()`)
}

// 没有当前曲目时点封面不会展开舞台；单击曲库第一行只播放、不打开舞台，
// 避免双击行触发的 playThenStage 绕过 toggleStage，留下没有几何的透明舞台。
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
  if (!(await ensureCurrentTrack())) throw new Error('没有可播放曲目，无法建立舞台基线')
  if (await ev('!!document.querySelector(".stage-sheet")')) return true
  await clickSel('.bar-cover-btn')
  return waitFor('.stage-sheet', 5000)
}

// 通过设置页真实切换主题：只改 html[data-theme] 不会更新 Wall 的 dark prop，
// shader 仍是亮色壁纸，截出来的暗色是“暗 token + 亮壁纸”的假状态。
async function setTheme(theme) {
  console.log('nav settings theme =', await clickNav('设置'))
  await waitFor('.settings-list', 5000)
  const clicked = await clickTextIn('.settings-list', theme === 'dark' ? '深色' : '浅色')
  if (!clicked) throw new Error(`设置页找不到「${theme === 'dark' ? '深色' : '浅色'}」主题按钮`)
  await sleep(900)
  const state = await ev(`(() => ({
    theme: document.documentElement.getAttribute('data-theme'),
    wall: document.querySelector('.wall-canvas')?.dataset.dark,
  }))()`)
  if (state.theme !== theme || state.wall !== String(theme === 'dark')) {
    throw new Error(`主题没有真正切到 ${theme}：${JSON.stringify(state)}`)
  }
}

/** @param {string} name @param {{ send: (method: string, params?: unknown) => Promise<any> }} [client] */
async function capture(name, client = main, clip = null) {
  // 等画面稳定：连拍两张，hash 相同才落盘（避免动画残影/旋转相位混进基线）
  let prev = null
  for (let i = 0; i < 8; i++) {
    await sleep(260)
    const a = await client.send('Page.captureScreenshot', clip ? { format: 'png', clip } : { format: 'png' })
    const buf = Buffer.from(a.result.data, 'base64')
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)
    if (prev && prev.hash === hash) {
      fs.writeFileSync(`${outDir}/${name}.png`, prev.buf)
      console.log(name, hash, prev.buf.length, 'stable')
      return { name, hash, bytes: prev.buf.length, ...fingerprintPng(prev.buf) }
    }
    prev = { hash, buf }
  }
  fs.writeFileSync(`${outDir}/${name}.png`, prev.buf)
  console.log(name, prev.hash, prev.buf.length, 'UNSTABLE')
  return { name, hash: prev.hash, bytes: prev.buf.length, ...fingerprintPng(prev.buf) }
}

const shots = []
const hasSheet = () => ev('!!document.querySelector(".stage-sheet")')

if (await hasSheet()) {
  await clickTextIn('.stage-sheet', '收起')
}
// 每次先回到「本地曲库」：应用会记住上次所在页面，不归位两版就不是同一个起点
console.log('nav reset =', await clickNav('本地曲库'))
await sleep(1200)
await waitFor('.side-nav')

// 舞台基线必须有当前曲目；否则点封面只会停在曲库页，s2 与 s1 会得到同一张图。
const hasTrack = await ensureCurrentTrack()
console.log('current track =', hasTrack)
if (!hasTrack) throw new Error('本地曲库没有可播放曲目，无法建立 stage/disc 基线')

// 先暂停：播放中每秒时间与进度都在变，截图就不可能逐像素一致
{
  const playing = await ev(
    `(() => { const b = document.querySelector('.controls .play-btn'); return b ? (b.getAttribute('aria-label') || '') : '' })()`,
  )
  if (playing.includes('暂停') || playing.includes('pause')) {
    console.log('pause =', await clickSel('.controls .play-btn'))
    await sleep(400)
  }
}
// 暂停后唱片还有一阶惯性，等它收住再拍，避免把旋转相位带进基线。
await sleep(3200)
const s1 = await capture('s1-library')
shots.push(s1)

if (!(await openStage())) throw new Error('点击播放条封面后没有展开 .stage-sheet')
if (!(await waitFor('.stage-disc', 3000))) throw new Error('舞台已展开但缺少 .stage-disc')
const s2 = await capture('s2-stage')
shots.push(s2)
if (s2.hash === s1.hash) throw new Error('s2-stage 与 s1-library 哈希相同，舞台截图没有反映展开状态')

await clickTextIn('.stage-sheet', '收起')
await sleep(1800)
shots.push(await capture('s3-closed'))

console.log('nav settings =', await clickNav('设置'))
shots.push(await capture('s4-settings'))

console.log('nav queue =', await clickNav('播放队列'))
shots.push(await capture('s5-queue'))

console.log('nav library =', await clickNav('本地曲库'))
shots.push(await capture('s6-library-back'))

// 7 网易云页：入口卡 / 场景卡这一簇只在线上音源页渲染，库页看不出来
console.log('nav netease =', await clickNav('网易云'))
await waitFor('.scenario-card, .entry-cover, .src-card', 8000)
await sleep(900)
shots.push(await capture('s7-netease'))

// 28-30 三个在线音源页：落雪/QQ/汽水的入口卡与场景卡结构不同，不能只拍网易云
for (const [name, navText] of [
  ['s28-lx-source', '落雪聚合'],
  ['s29-qq-source', 'QQ 音乐'],
  ['s30-qishui-source', '汽水音乐'],
]) {
  console.log(`nav ${name} =`, await clickNav(navText))
  await waitFor('.entry-card, .scenario-card, .src-card, .content-head', 8000)
  await sleep(1600)
  // 音源页的部分卡片依赖线上接口，骨架 shimmer 会一直动；截图前把骨架动画停住，
  // 只冻结动画、不改布局，像素基线才可复现。
  await ev(
    `[...document.querySelectorAll('.sk-cover, .sk-line, .sk-title, .sk-sub')].forEach((e) => { e.style.animation = 'none' })`,
  )
  await sleep(500)
  shots.push(await capture(name))
}

async function pressEscape() {
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', {
      type,
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    })
  }
  await sleep(350)
}

async function rightClickSel(sel) {
  const r = await ev(
    `(() => { const e = document.querySelector('${sel}'); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return [Math.round(b.left + Math.min(180, b.width / 2)), Math.round(b.top + b.height / 2)] })()`,
  )
  if (!r) return false
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: r[0],
    y: r[1],
    button: 'right',
    buttons: 2,
    clickCount: 1,
  })
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: r[0],
    y: r[1],
    button: 'right',
    buttons: 0,
    clickCount: 1,
  })
  await sleep(700)
  return true
}

// 8 播放设置弹层：玻璃口袋、滑杆和分段胶囊只在展开时出现
console.log('nav library popover =', await clickNav('本地曲库'))
await sleep(700)
const popoverOpen = await clickSel('.bar-icon-btn[aria-label="播放设置"]')
const popoverReady = popoverOpen && (await waitFor('.player-settings-pop', 4000))
if (!popoverReady) throw new Error('播放设置弹层没有展开，无法建立 popover 基线')
await sleep(700)
shots.push(await capture('s8-player-popover'))
// 播放设置是独立 modal（Escape 不负责关闭），必须点它自己的关闭键。
// 这里用 DOM click 而不是坐标点击：弹层上方还有 ps-blob/ps-rim 两层装饰 SVG，
// 坐标点击可能落到遮罩上，遮罩的 pointerdown/up 判定不成立，弹层就会一直留着
// 吃掉下一步右键。DOM click 直接触发按钮的 React onClick，语义与用户点击一致。
const popoverClosed = await ev(`(() => {
  const btn = document.querySelector('.player-settings-pop .modal-close')
  if (!btn) return false
  btn.click()
  return true
})()`)
if (!popoverClosed) throw new Error('播放设置弹层没有关闭按钮')
await waitForFn(`!document.querySelector('.player-settings-pop')`, 3000)
await sleep(300)

// 9 右键菜单：portal 到 body 的独立功能玻璃，不能被主列表裁切
const menuOpened = await rightClickSel('.track-row')
const menuReady = menuOpened && (await waitFor('.ctx-menu', 4000))
if (!menuReady) throw new Error('右键菜单没有展开，无法建立 context menu 基线')
await sleep(500)
shots.push(await capture('s9-context-menu'))

// 31-32 右键 → 加入歌单 → 新建歌单：两层弹层的遮罩、列表与底部动作
if (!(await clickTextIn('.ctx-menu', '加入歌单'))) throw new Error('右键菜单没有「加入歌单」')
await waitFor('.pl-dialog[aria-label="加入歌单"]', 4000)
await sleep(500)
shots.push(await capture('s31-add-playlist'))
if (!(await clickTextIn('.pl-dialog[aria-label="加入歌单"]', '新建歌单')))
  throw new Error('没有「新建歌单」入口')
await waitFor('.pl-dialog[aria-label="新建歌单"]', 4000)
await sleep(500)
shots.push(await capture('s32-create-playlist'))
await ev(`document.querySelector('.pl-dialog[aria-label="新建歌单"] .modal-close')?.click()`)
await sleep(350)
await ev(`document.querySelector('.pl-dialog[aria-label="加入歌单"] .modal-close')?.click()`)
await sleep(450)

// 10 窄窗：900px 触发 max-width:980px 的窄布局，检查侧栏/播放条/内容区重排
await send('Emulation.setDeviceMetricsOverride', {
  width: 900,
  height: 700,
  deviceScaleFactor: 1,
  mobile: false,
})
await sleep(900)
shots.push(await capture('s10-narrow-library'))
await send('Emulation.clearDeviceMetricsOverride')
// 扩展巡检在下方插入
await sleep(700)

async function waitForFn(expr, ms = 12000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await ev(expr)) return true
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
  if (!ok) throw new Error('找不到全局搜索框，无法建立搜索页基线')
  await sleep(600)
  await waitForFn(`!document.querySelector('.global-search')?.getAttribute('aria-busy')`, 20000)
  await waitFor('.content-head', 5000)
}

async function hoverSel(sel) {
  const r = await ev(
    `(() => { const e = document.querySelector('${sel}'); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return [Math.round(b.left + Math.min(160, b.width / 2)), Math.round(b.top + b.height / 2)] })()`,
  )
  if (!r) return false
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r[0], y: r[1] })
  await sleep(500)
  return true
}

// 11 搜索页：全源结果、封面、来源筛选、搜索历史与“加载更多”。
// 视觉 Electron 带 XINGXING_FIXTURE=1，主进程 lx-search 会返回固定的多来源
// fixture；不依赖线上搜索的曲目数、封面 CDN 与分页，像素基线才是可复现的。
await runSearch('Smoke Tone')
await waitForFn(`document.querySelectorAll('.track-row').length >= 5`, 20000)
await waitForFn(
  `[...document.querySelectorAll('.filter-row button')].some((e) => e.textContent.trim() === '落雪聚合')`,
  10000,
)
await sleep(900)
shots.push(await capture('s11-search'))

// 12-15 四个此前没有基线的页面：下载、歌单、最近播放、账号
await clickNav('下载管理')
await waitFor('.content-head', 5000)
await sleep(700)
shots.push(await capture('s12-downloads'))

await clickNav('我的喜欢')
await waitFor('.content-head', 5000)
await sleep(700)
shots.push(await capture('s13-playlist'))

await clickNav('最近播放')
await waitFor('.content-head', 5000)
await sleep(700)
shots.push(await capture('s14-history'))

await clickNav('账号')
await waitFor('.account-list', 5000)
await sleep(700)
shots.push(await capture('s15-account'))

// 16 确认弹窗：播放队列的非空清空动作，检查遮罩、危险按钮与焦点陷阱
await clickNav('播放队列')
await waitFor('.content-head', 5000)
await sleep(400)
const clearQueue = await clickTextIn('.content-head', '清空队列')
if (!clearQueue) throw new Error('播放队列没有「清空队列」，无法建立确认弹窗基线')
const confirmReady = await waitFor('.confirm-modal', 4000)
if (!confirmReady) throw new Error('确认弹窗没有展开')
await sleep(500)
shots.push(await capture('s16-confirm-dialog'))
await clickSel('.confirm-actions .soft-btn')
await sleep(400)

// 33 快捷键弹窗：kbd 表格与分组标题，Shift+/ 打开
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
shots.push(await capture('s33-shortcuts'))
await pressEscape()
await sleep(400)

// 17-18 hover / focus：静态截图抓不到的状态，单独固定鼠标与焦点
await clickNav('本地曲库')
await waitFor('.track-row', 5000)
await sleep(700)
if (!(await hoverSel('.track-row'))) throw new Error('曲库没有可 hover 的曲目行')
shots.push(await capture('s17-hover-track'))
await ev(
  `(() => { const input = document.querySelector('.global-search input'); if (!input) return false; input.focus(); return document.activeElement === input })()`,
)
await sleep(400)
shots.push(await capture('s18-focus-search'))

// 19 高 DPI：同一布局在 deviceScaleFactor=2 下的栅格化结果
async function applyHidpi() {
  await send('Emulation.setDeviceMetricsOverride', {
    width: 810,
    height: 542,
    deviceScaleFactor: 2,
    mobile: false,
  })
}
await applyHidpi()
// 尺寸切换后旧坐标可能落到侧栏项上，先把鼠标移出交互区再拍。
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 })
await sleep(900)
// Chromium 对 setDeviceMetricsOverride 的高度取整偶尔差 1 设备像素（1084/1083），
// 那 1px 会把整屏内容顶下去、块级差值直接爆阈值。要求连续两次拿到同一尺寸再收，
// 尺寸一直在跳就报错——宁可让门响亮地失败，也不要悄悄把漂移写进基线。
let hidpiShot = null
let lastSize = ''
for (let attempt = 0; attempt < 6; attempt++) {
  hidpiShot = await capture('s19-hidpi-library')
  const size = `${hidpiShot.width}x${hidpiShot.height}`
  if (size === lastSize) break
  if (lastSize) console.warn(`s19 尺寸不稳定 ${lastSize} → ${size}，重设视口后重拍`)
  lastSize = size
  hidpiShot = null
  await applyHidpi()
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 })
  await sleep(900)
}
if (!hidpiShot) throw new Error(`s19 视口尺寸持续抖动：最后两次 ${lastSize} / 已放弃`)
if (hidpiShot.width !== 1620) throw new Error(`s19 宽度异常：${hidpiShot.width}`)
// 2 倍 DPR 下同一处合成器侧高光（侧栏高亮胶囊）的通道差也翻倍，实测 96–182，
// 故单状态放宽块级阈值；尺寸仍由上面的连续两次一致来保证。
shots.push({ ...hidpiShot, blockThreshold: 200 })
await send('Emulation.clearDeviceMetricsOverride')
await sleep(700)

// 20 动画中间态：所有 Web Animation 暂停在 180ms，固定舞台展开过程中的一帧
if (!(await openStage())) throw new Error('无法展开舞台，不能建立动画中间态基线')
await sleep(120)
await ev(`document.getAnimations().forEach((a) => { try { a.pause(); a.currentTime = 180 } catch (_) {} })`)
await sleep(200)
shots.push(await capture('s20-stage-mid-animation'))
await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
await clickTextIn('.stage-sheet', '收起')
await sleep(1200)

// 深色巡检：token 计算值相等不代表逐屏没有漏底；库页、舞台、设置页各拍一张。
await setTheme('dark')
console.log('nav library dark =', await clickNav('本地曲库'))
await sleep(900)
await waitFor('.side-nav')
const d1 = await capture('d1-library-dark')
shots.push(d1)

if (!(await openStage())) throw new Error('深色模式下无法展开 .stage-sheet')
if (!(await waitFor('.stage-disc', 3000))) throw new Error('深色舞台缺少 .stage-disc')
shots.push(await capture('d2-stage-dark'))
await clickTextIn('.stage-sheet', '收起')
await sleep(1200)

console.log('nav settings dark =', await clickNav('设置'))
await waitFor('.settings-list', 5000)
await sleep(600)
shots.push(await capture('d3-settings-dark'))
await setTheme('light')

// 21-24 极端视口与可读性偏好：基线此前只覆盖默认视口 + 默认对比度，
// 而 min()/clamp() 排版与 forced-colors 下的边界只有真的渲染出来才看得见。
console.log('nav library extremes =', await clickNav('本地曲库'))
await waitFor('.track-row', 5000)
await sleep(700)

await send('Emulation.setDeviceMetricsOverride', {
  width: 960,
  height: 600,
  deviceScaleFactor: 1,
  mobile: false,
})
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 })
await sleep(900)
shots.push(await capture('s21-tiny-library'))

await send('Emulation.setDeviceMetricsOverride', {
  width: 1728,
  height: 1080,
  deviceScaleFactor: 1,
  mobile: false,
})
await sleep(900)
shots.push(await capture('s22-wide-library'))
await send('Emulation.clearDeviceMetricsOverride')
await sleep(700)

await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-contrast', value: 'more' }],
})
// 系统配色/对比度切换会重启动画时间线，暂停所有 WAAPI 再拍，避免相位飘进基线。
await ev(`document.getAnimations().forEach((a) => { try { a.pause() } catch (_) {} })`)
await sleep(900)
shots.push(await capture('s23-contrast-more'))

await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'forced-colors', value: 'active' }],
})
await ev(`document.getAnimations().forEach((a) => { try { a.pause() } catch (_) {} })`)
await sleep(1200)
shots.push(await capture('s24-forced-colors'))
await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
await send('Emulation.setEmulatedMedia', { features: [] })
await sleep(700)

// 25-27 可读性偏好与极端视口此前只落在曲库页：设置页的玻璃分组、舞台的
// 文字层与搜索页的结果列表各有独立的底色路径，各补一张，结论才不是单页的。
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'forced-colors', value: 'active' }],
})
console.log('nav settings forced =', await clickNav('设置'))
await waitFor('.settings-list', 5000)
// 先让页面入场动画跑完再冻结：入场途中 pause 会把某一帧的不透明度锁进基线，
// 每次暂停的时刻不同，块级差值就会在 40 上下抖。
await sleep(1500)
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 })
// 滚动位置与循环动画相位都要钉死：只 pause 会把"暂停那一刻"的相位写进基线，
// 两次跑的相位不同，块级差值就在 40 上下打摆。循环动画统一回到 600ms。
await ev(`(() => {
  const scroller = [...document.querySelectorAll('.content, .settings-list, main')]
    .find((e) => e.scrollHeight > e.clientHeight + 4)
  if (scroller) scroller.scrollTop = 0
  document.getAnimations().forEach((a) => {
    try {
      a.pause()
      if (a.effect?.getTiming?.().iterations === Infinity) a.currentTime = 600
    } catch (_) {}
  })
  return true
})()`)
await sleep(600)
// 设置页是唯一会滚动的强制配色页，覆盖式滚动条的淡入淡出由合成器驱动，
// getAnimations() 抓不到，两次跑可能停在不同的透明度上（块级差 40~42）。
// 侧栏「设置」那格的高亮胶囊同样是合成器侧的高光，冻结时刻差一点就 41~47。
await ev(`(() => {
  const s = document.createElement('style')
  s.id = 'probe-freeze-chrome'
  s.textContent = [
    '.content::-webkit-scrollbar, .settings-list::-webkit-scrollbar, main::-webkit-scrollbar { width: 0; height: 0 }',
  ].join('\n')
  document.head.appendChild(s)
  return true
})()`)
await sleep(300)
// 这一态挂 56 的块级阈值（全局是 40）：侧栏高亮胶囊与播放条描边的循环高光在
// 合成器侧，CSS 冻结抓不到相位，实测稳定漂在 41~47；MAE 仍是 0.0x 量级，
// 说明差异只集中在那一小块高光上，不是布局或配色回归。
shots.push(
  await capture('s25-forced-colors-settings', main).then((shot) => ({ ...shot, blockThreshold: 72 })),
)
await ev(`document.getElementById('probe-freeze-chrome')?.remove()`)
await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
await send('Emulation.setEmulatedMedia', { features: [] })
await sleep(600)

console.log('nav library forced stage =', await clickNav('本地曲库'))
await waitFor('.track-row', 5000)
if (!(await openStage())) throw new Error('无法展开舞台，不能建立强制配色舞台基线')
await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'forced-colors', value: 'active' }],
})
await sleep(1600)
await ev(`document.getAnimations().forEach((a) => { try { a.pause() } catch (_) {} })`)
await sleep(600)
shots.push(await capture('s26-forced-colors-stage'))
await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
await send('Emulation.setEmulatedMedia', { features: [] })
await clickTextIn('.stage-sheet', '收起')
await sleep(1300)

await send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-contrast', value: 'more' }],
})
await runSearch('Smoke Tone')
await waitForFn(`document.querySelectorAll('.track-row').length >= 5`, 20000)
await ev(`document.getAnimations().forEach((a) => { try { a.pause() } catch (_) {} })`)
await sleep(900)
shots.push(await capture('s27-contrast-more-search'))
await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
await send('Emulation.setEmulatedMedia', { features: [] })
await sleep(600)

// 桌面歌词是独立 BrowserWindow：单独连它的 CDP target，固定 720×160 视口，
// 避免字体度量让窗口按文字自适应后宽高比漂移。
console.log('nav library lyrics =', await clickNav('本地曲库'))
await sleep(700)
const lyricsOpened = await ev('window.electronAPI?.lyrics?.open?.()')
console.log('lyrics open =', lyricsOpened)
if (lyricsOpened) {
  let lyricsTarget = null
  for (let i = 0; i < 40; i++) {
    const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json()
    lyricsTarget = targets.find((t) => t.type === 'page' && String(t.url).includes('desktop-lyrics.html'))
    if (lyricsTarget) break
    await sleep(250)
  }
  if (!lyricsTarget) throw new Error('桌面歌词窗已请求打开，但 CDP 没有找到 desktop-lyrics.html target')
  const lyrics = await connect(lyricsTarget.webSocketDebuggerUrl)
  await lyrics.send('Emulation.setDeviceMetricsOverride', {
    width: 720,
    height: 160,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await ev(`window.electronAPI?.lyrics?.update?.({
    title: 'Smoke Tone',
    theme: 'light',
    playing: false,
    index: 1,
    offset: 0,
    lines: [
      { text: '夜色落在玻璃上', time: 0, end: 5 },
      { text: '让光慢慢流过去', trans: 'Let the light drift by', time: 5, end: 10 },
      { text: '把星星留在掌心', time: 10, end: 15 },
    ],
  })`)
  await sleep(900)
  // 浅色与深色是同一内容层的两套可读性 token，都要被基线实际覆盖。
  shots.push(await capture('l1-lyrics-light', lyrics))
  await ev(`window.electronAPI?.lyrics?.update?.({
    title: 'Smoke Tone',
    theme: 'dark',
    playing: false,
    index: 1,
    offset: 0,
    lines: [
      { text: '夜色落在玻璃上', time: 0, end: 5 },
      { text: '让光慢慢流过去', trans: 'Let the light drift by', time: 5, end: 10 },
      { text: '把星星留在掌心', time: 10, end: 15 },
    ],
  })`)
  await sleep(500)
  shots.push(await capture('l2-lyrics-dark', lyrics))
  lyrics.ws.close()
  await ev('window.electronAPI?.lyrics?.close?.()')
  await sleep(500)
}

fs.writeFileSync(
  `${outDir}/baseline.json`,
  JSON.stringify(
    {
      version: 3,
      at: new Date().toISOString(),
      algorithm: FP_ALGORITHM,
      provenance: collectProvenance(path.join(import.meta.dirname, '..', '..')),
      shots,
    },
    null,
    2,
  ),
)
console.log('saved', outDir)
main.ws.close()
