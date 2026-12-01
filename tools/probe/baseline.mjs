/* 静态截图基线：只跑「页面级」状态，不碰动画、不钉帧。给 CSS 去重提供像素比对参照：改前存一份，改后逐状态算 MAE。侧栏项一律按 .side-nav 里的文字定位，避免坐标落到歌单行。 */
import fs from 'node:fs'
import crypto from 'node:crypto'

const outDir = process.argv[2] || '_probe/baseline'
fs.mkdirSync(outDir, { recursive: true })

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((t) => t.type === 'page' && String(t.url).includes('5173'))
const ws = new WebSocket(page.webSocketDebuggerUrl)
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

async function capture(name) {
  // 等画面稳定：连拍两张，hash 相同才落盘（避免动画残影/旋转相位混进基线）
  let prev = null
  for (let i = 0; i < 8; i++) {
    await sleep(260)
    const a = await send('Page.captureScreenshot', { format: 'png' })
    const buf = Buffer.from(a.result.data, 'base64')
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)
    if (prev && prev.hash === hash) {
      fs.writeFileSync(`${outDir}/${name}.png`, prev.buf)
      console.log(name, hash, prev.buf.length, 'stable')
      return { name, hash, bytes: prev.buf.length }
    }
    prev = { hash, buf }
  }
  fs.writeFileSync(`${outDir}/${name}.png`, prev.buf)
  console.log(name, prev.hash, prev.buf.length, 'UNSTABLE')
  return { name, hash: prev.hash, bytes: prev.buf.length }
}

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

const shots = []
const hasSheet = () => ev('!!document.querySelector(".stage-sheet")')

if (await hasSheet()) {
  await clickTextIn('.stage-sheet', '收起')
}
// 每次先回到「本地曲库」：应用会记住上次所在页面，不归位两版就不是同一个起点
console.log('nav reset =', await clickNav('本地曲库'))
await sleep(1200)
await waitFor('.side-nav')
shots.push(await capture('s1-library'))

await clickSel('.bar-cover')
await sleep(2400)
shots.push(await capture('s2-stage'))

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

fs.writeFileSync(`${outDir}/baseline.json`, JSON.stringify({ at: new Date().toISOString(), shots }, null, 2))
console.log('saved', outDir)
ws.close()
