/* 静态截图基线：只跑「页面级」状态，不碰动画、不钉帧。给 CSS 去重提供像素比对参照：改前存一份，改后逐状态算 MAE。侧栏项一律按 .side-nav 里的文字定位，避免坐标落到歌单行。 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import { fingerprintPng } from './visualFingerprint.mjs'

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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
async function capture(name, client = main) {
  // 等画面稳定：连拍两张，hash 相同才落盘（避免动画残影/旋转相位混进基线）
  let prev = null
  for (let i = 0; i < 8; i++) {
    await sleep(260)
    const a = await client.send('Page.captureScreenshot', { format: 'png' })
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
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'right', clickCount: 1 })
  }
  await sleep(500)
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
// 播放设置是独立 modal（Escape 不负责关闭），必须点它自己的关闭键，
// 否则遮罩会吃掉下一步右键，context menu 永远等不到。
const popoverClosed = await clickSel('.player-settings-pop .modal-close')
if (!popoverClosed) throw new Error('播放设置弹层没有关闭按钮')
await sleep(500)

// 9 右键菜单：portal 到 body 的独立功能玻璃，不能被主列表裁切
const menuOpened = await rightClickSel('.track-row')
const menuReady = menuOpened && (await waitFor('.ctx-menu', 4000))
if (!menuReady) throw new Error('右键菜单没有展开，无法建立 context menu 基线')
await sleep(500)
shots.push(await capture('s9-context-menu'))
await pressEscape()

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
await sleep(700)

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
    playing: true,
    index: 1,
    offset: 0,
    lines: [
      { text: '夜色落在玻璃上', time: 0, end: 5 },
      { text: '让光慢慢流过去', trans: 'Let the light drift by', time: 5, end: 10 },
      { text: '把星星留在掌心', time: 10, end: 15 },
    ],
  })`)
  await sleep(1200)
  shots.push(await capture('l1-lyrics-light', lyrics))
  lyrics.ws.close()
  await ev('window.electronAPI?.lyrics?.close?.()')
  await sleep(500)
}

fs.writeFileSync(
  `${outDir}/baseline.json`,
  JSON.stringify({ at: new Date().toISOString(), algorithm: 'block-rgb-64', shots }, null, 2),
)
console.log('saved', outDir)
main.ws.close()
