/* 打开桌面歌词浮窗，抓它的 DOM/首帧，然后关掉。独立 BrowserWindow 不归主窗口审计覆盖 */
import fs from 'node:fs'
import http from 'node:http'

const get = (u) =>
  new Promise((res, rej) => {
    http
      .get(u, (r) => {
        let b = ''
        r.on('data', (c) => {
          b += c
        })
        r.on('end', () => res(b))
      })
      .on('error', rej)
  })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const connect = async (url) => {
  const ws = new WebSocket(url)
  let seq = 0
  const pending = new Map()
  const events = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
      return
    }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type))
      events.push(`${m.params.type}: ${m.params.args.map((a) => a.value || a.description || '').join(' ')}`)
    if (m.method === 'Runtime.exceptionThrown') events.push(`exception: ${m.params.exceptionDetails.text}`)
  })
  await new Promise((res) => ws.addEventListener('open', res, { once: true }))
  const send = (method, params) =>
    new Promise((res) => {
      const id = ++seq
      pending.set(id, res)
      ws.send(JSON.stringify({ id, method, params }))
    })
  const ev = async (expr) =>
    (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result
      ?.result?.value
  return { ws, send, ev, events }
}

const main = (await get('http://127.0.0.1:9222/json/list')).toString()
const page = JSON.parse(main).find((p) => p.type === 'page' && p.url.includes('5173'))
const m = await connect(page.webSocketDebuggerUrl)
await m.send('Runtime.enable', {})
await m.ev(
  `(() => { const api = window.electronAPI || window.api; const b=[...document.querySelectorAll('.bar-icon-btn')]; return b.length })()`,
)
const opened = await m.ev(`(() => {
  const api = window.electronAPI || window.api
  if (!api) return 'no-api'
  const btn = [...document.querySelectorAll('.bar-icon-btn')].find((b) => (b.getAttribute('title') || b.getAttribute('aria-label') || '').includes('歌词'))
  if (btn) { btn.click(); return 'btn' }
  api.desktopLyricsOpen?.(); return 'api'
})()`)
console.log('触发方式 =', opened)
await sleep(1500)

const targets = JSON.parse((await get('http://127.0.0.1:9222/json/list')).toString())
const ly = targets.find((p) => p.url.includes('desktop-lyrics'))
console.log('歌词窗口 target =', ly ? ly.url : '（没出现）')
if (ly) {
  const w = await connect(ly.webSocketDebuggerUrl)
  await w.send('Runtime.enable', {})
  await sleep(600)
  const info = await w.ev(`(() => ({
    text: (document.body.innerText || '').trim().slice(0, 60),
    nodes: document.querySelectorAll('*').length,
    size: [document.documentElement.clientWidth, document.documentElement.clientHeight],
    style: (() => { const s=[...document.querySelectorAll('*')].map(e=>getComputedStyle(e)); return s.filter(x=>x.display==='none').length })(),
    opacity: getComputedStyle(document.body).opacity
  }))()`)
  console.log('歌词窗内容 =', JSON.stringify(info))
  const shot = await w.send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync('_probe/desktop-lyrics.png', Buffer.from(shot.result.data, 'base64'))
  console.log('saved _probe/desktop-lyrics.png  错误/警告 =', w.events.length)
  w.events.slice(0, 5).forEach((e) => console.log('   ', e))
  w.ws.close()
}
/*
 * 关掉，避免留一个浮窗。按 aria-label 精确点"桌面歌词"那颗：按 .className.includes('on') 会先命中播放模式按钮（它非顺序播放时也带 on），结果是"关了别的东西、
 * 歌词窗还开着"，探针自己误报。
 */
await m.ev(
  `(() => { const api = window.electronAPI || window.api; const btn = [...document.querySelectorAll('.bar-icon-btn')].find((b) => b.getAttribute('aria-label') === '桌面歌词'); if (btn) btn.click(); else api?.desktopLyricsClose?.() })()`,
)
await sleep(800)
const after = JSON.parse((await get('http://127.0.0.1:9222/json/list')).toString())
console.log(
  '关闭后仍存在的歌词窗 =',
  after.some((p) => p.url.includes('desktop-lyrics')),
)
console.log('主窗口错误/警告 =', m.events.length)
m.events.slice(0, 5).forEach((e) => console.log('   ', e))
m.ws.close()
