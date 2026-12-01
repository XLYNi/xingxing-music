/* 真实链路：点播放条上的"桌面歌词"按钮打开浮窗 → 浮窗应跟着应用主题；再在设置页切深浅，浮窗要实时跟着变。用法：node tools/probe/lyrics-live-theme.mjs */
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

const conn = async (url, label) => {
  const ws = new WebSocket(url)
  let n = 0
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
      events.push(
        `${label} ${m.params.type}: ${m.params.args.map((a) => a.value || a.description || '').join(' ')}`,
      )
    if (m.method === 'Runtime.exceptionThrown')
      events.push(`${label} exception: ${m.params.exceptionDetails.text}`)
  })
  await new Promise((res) => ws.addEventListener('open', res, { once: true }))
  const send = (method, params) =>
    new Promise((res) => {
      const id = ++n
      pending.set(id, res)
      ws.send(JSON.stringify({ id, method, params }))
    })
  const ev = async (expr) =>
    (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result
      ?.result?.value
  return { ws, send, ev, events }
}

const list = async () => JSON.parse(await get('http://127.0.0.1:9222/json/list'))
const mainT = (await list()).find((p) => p.type === 'page' && p.url.includes('5173'))
const m = await conn(mainT.webSocketDebuggerUrl, 'main')
await m.send('Runtime.enable', {})
await sleep(400)

/* 1. 用真按钮打开（这会翻转 React 里的 desktopLyrics，payload 才会带上 theme） */
console.log('应用主题 =', await m.ev(`document.documentElement.getAttribute('data-theme')`))
console.log(
  '点按钮 =',
  await m.ev(`(() => {
  const b = [...document.querySelectorAll('.bar-icon-btn')].find((x) => (x.getAttribute('title') || '').includes('歌词'))
  if (!b) return 'no-button'
  b.click(); return 'clicked'
})()`),
)
await sleep(2000)

const ly = (await list()).find((p) => p.url.includes('desktop-lyrics'))
if (!ly) {
  console.log('浮窗没出现')
  m.ws.close()
  process.exit(1)
}
const w = await conn(ly.webSocketDebuggerUrl, 'lyrics')
await sleep(500)
const read = async () =>
  w.ev(`(() => ({ theme: document.documentElement.dataset.theme,
  bg: getComputedStyle(document.body).backgroundImage.slice(0, 30),
  text: (document.querySelector('.cur') || {}).textContent || '(空态)' }))()`)
console.log('打开后 =', JSON.stringify(await read()))

/* 2. 到设置页把主题切到深色，看浮窗是否跟过去 */
await m.ev(
  `(() => { const el=[...document.querySelectorAll('.side-nav .nav-item')].find(e=>e.textContent.trim()==='设置'); if(el) el.click() })()`,
)
await sleep(900)
console.log(
  '点"深色" =',
  await m.ev(`(() => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '深色')
  if (!b) return 'no-toggle'
  b.click(); return 'clicked'
})()`),
)
await sleep(900)
console.log('切深后 应用 =', await m.ev(`document.documentElement.getAttribute('data-theme')`))
console.log('切深后 浮窗 =', JSON.stringify(await read()))
await w
  .send('Page.captureScreenshot', { format: 'png' })
  .then((s) => fs.writeFileSync('_probe/lyrics-live-dark.png', Buffer.from(s.result.data, 'base64')))

/* 3. 切回浅色 */
await m.ev(
  `(() => { const b=[...document.querySelectorAll('button')].find((x)=>x.textContent.trim()==='浅色'); if(b) b.click() })()`,
)
await sleep(900)
console.log('切回浅 应用 =', await m.ev(`document.documentElement.getAttribute('data-theme')`))
console.log('切回浅 浮窗 =', JSON.stringify(await read()))
await w
  .send('Page.captureScreenshot', { format: 'png' })
  .then((s) => fs.writeFileSync('_probe/lyrics-live-light.png', Buffer.from(s.result.data, 'base64')))

/* 4. 关掉浮窗，回本地曲库。注意必须按 title 找按钮：'.on' 这个类别的按钮不止一个 */
await m.ev(
  `(() => { const b=[...document.querySelectorAll('.bar-icon-btn')].find((x)=>(x.getAttribute('title')||'').includes('歌词')); if(b) b.click() })()`,
)
await sleep(800)
console.log('关闭后 target 数 =', (await list()).filter((p) => p.url.includes('desktop-lyrics')).length)
await m.ev(
  `(() => { const el=[...document.querySelectorAll('.side-nav .nav-item')].find(e=>e.textContent.trim()==='本地曲库'); if(el) el.click() })()`,
)
console.log('错误/警告：main =', m.events.length, ' lyrics =', w.events.length)
m.events.slice(0, 4).forEach((e) => console.log('   ', e))
w.events.slice(0, 4).forEach((e) => console.log('   ', e))
w.ws.close()
m.ws.close()
