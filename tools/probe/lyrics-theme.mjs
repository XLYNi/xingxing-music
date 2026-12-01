/*
 * 桌面歌词浮窗：验证主题切换 + 长句自动缩字。直接调用窗口里的 render，注入两份假数据各截一张：1) 浅色主题 + 一条超长句（应缩字号，不被省略号截断）
 * 2) 深色主题 + 正常句（应保持 24px）
 * 用法：node tools/probe/lyrics-theme.mjs
 */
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

/* 1. 打开浮窗 */
const main = await connect(
  JSON.parse(await get('http://127.0.0.1:9222/json/list')).find(
    (p) => p.type === 'page' && p.url.includes('5173'),
  ).webSocketDebuggerUrl,
)
await main.send('Runtime.enable', {})
console.log('打开 =', await main.ev(`(() => { window.electronAPI.desktopLyricsOpen(); return 'called' })()`))
await sleep(1800)

const target = JSON.parse(await get('http://127.0.0.1:9222/json/list')).find((p) =>
  p.url.includes('desktop-lyrics'),
)
if (!target) {
  console.log('浮窗没出现，中止')
  main.ws.close()
  process.exit(1)
}
const w = await connect(target.webSocketDebuggerUrl)
await w.send('Runtime.enable', {})
await sleep(500)

const LONG = '我在凌晨三点半的便利店里听见一首很久没听过的歌然后突然想起了你'

/* 浅色 + 长句 */
await w.ev(
  `render(${JSON.stringify({ lines: [{ text: LONG, trans: 'A very long line to test shrink-to-fit' }, { text: '下一句预览' }], index: 0, title: 't', playing: true, theme: 'light' })})`,
)
await sleep(400)
const light = await w.ev(`(() => { const c=document.querySelector('.cur'); const cs=getComputedStyle(c);
  return { theme: document.documentElement.dataset.theme, size: cs.fontSize, clipped: c.scrollWidth > c.clientWidth,
           ellipsis: cs.textOverflow, bg: getComputedStyle(document.body).backgroundImage.slice(0, 42),
           color: cs.color, bodyH: document.body.clientHeight } })()`)
console.log('浅色+长句 =', JSON.stringify(light))
let shot = await w.send('Page.captureScreenshot', { format: 'png' })
fs.writeFileSync('_probe/lyrics-light-long.png', Buffer.from(shot.result.data, 'base64'))

/* 深色 + 短句 */
await w.ev(
  `render(${JSON.stringify({ lines: [{ text: '终于忘记你的时候你出现在我的梦里', trans: '作曲 : deca joins' }], index: 0, title: 't', playing: true, theme: 'dark' })})`,
)
await sleep(400)
const dark = await w.ev(`(() => { const c=document.querySelector('.cur'); const cs=getComputedStyle(c);
  return { theme: document.documentElement.dataset.theme, size: cs.fontSize, clipped: c.scrollWidth > c.clientWidth,
           bg: getComputedStyle(document.body).backgroundImage.slice(0, 42), color: cs.color } })()`)
console.log('深色+短句 =', JSON.stringify(dark))
shot = await w.send('Page.captureScreenshot', { format: 'png' })
fs.writeFileSync('_probe/lyrics-dark.png', Buffer.from(shot.result.data, 'base64'))

/* 空态 */
await w.ev(`render({ lines: [], index: -1, title: '尚未播放', playing: false, theme: 'dark' })`)
await sleep(300)
await w
  .send('Page.captureScreenshot', { format: 'png' })
  .then((s) => fs.writeFileSync('_probe/lyrics-empty.png', Buffer.from(s.result.data, 'base64')))

console.log('浮窗错误/警告 =', w.events.length)
w.events.slice(0, 5).forEach((e) => console.log('   ', e))
/* 关掉，别留浮窗 */
await main.ev(`(() => { window.electronAPI.desktopLyricsClose(); return 1 })()`)
await sleep(700)
console.log(
  '关闭后 target 数 =',
  JSON.parse(await get('http://127.0.0.1:9222/json/list')).filter((p) => p.url.includes('desktop-lyrics'))
    .length,
)
console.log('主窗口错误/警告 =', main.events.length)
w.ws.close()
main.ws.close()
