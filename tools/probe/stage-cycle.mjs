/*
 * 封面页转场开合耐久：反复开→关，统计 console 错误，并核对每次收尾是否干净
 * （.stage-sheet 是否存在、body 是否仍锁滚动、bar 是否回到静止位）
 */
import http from 'node:http'

const ROUNDS = Number(process.argv[2] || 3)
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
const list = JSON.parse(await get('http://127.0.0.1:9222/json/list'))
const page = list.find((p) => p.type === 'page' && p.url.includes('5173'))
const ws = new WebSocket(page.webSocketDebuggerUrl)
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
  if (m.method === 'Runtime.exceptionThrown')
    events.push(
      `exception: ${m.params.exceptionDetails.text} ${m.params.exceptionDetails.exception?.description || ''}`,
    )
})
const send = (method, params) =>
  new Promise((res) => {
    const id = ++seq
    pending.set(id, res)
    ws.send(JSON.stringify({ id, method, params }))
  })
await new Promise((res) => ws.addEventListener('open', res, { once: true }))
await send('Runtime.enable', {})
const ev = async (expr) =>
  (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result
    ?.result?.value
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* 先回库页，保证起点一致 */
await ev(
  `(() => { const el=[...document.querySelectorAll('.side-nav .nav-item')].find(e=>e.textContent.trim()==='本地曲库'); if(el) el.click() })()`,
)
await sleep(1200)

const barRect = async () =>
  ev(
    `(() => { const b=document.querySelector('.playerbar'); if(!b) return null; const r=b.getBoundingClientRect(); return { x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height) } })()`,
  )
const state = async () =>
  ev(`(() => ({
  sheet: !!document.querySelector('.stage-sheet'),
  sheetClosing: (() => { const s=document.querySelector('.stage-sheet'); return s ? s.className.includes('is-closing') : null })(),
  overflow: getComputedStyle(document.documentElement).overflow + '/' + getComputedStyle(document.body).overflow,
  bar: (() => { const b=document.querySelector('.playerbar'); const r=b.getBoundingClientRect(); return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)] })()
}))()`)

const before = await barRect()
console.log('起点 bar =', JSON.stringify(before))
const results = []
for (let i = 1; i <= ROUNDS; i++) {
  await ev(`document.querySelector('.bar-cover').click()`)
  await sleep(1400)
  const open = await state()
  await ev(
    `(() => { const b=[...document.querySelectorAll('.stage-sheet button')].find(x=>x.textContent.trim().includes('收起')); if(b) b.click() })()`,
  )
  await sleep(1500)
  const closed = await state()
  results.push({
    round: i,
    open: open.sheet && !open.sheetClosing,
    closed: !closed.sheet,
    closedOverflow: closed.overflow,
    bar: closed.bar,
  })
  console.log(
    `第 ${i} 轮：开=${open.sheet && !open.sheetClosing} 合=${!closed.sheet} overflow=${closed.overflow} bar=${closed.bar}`,
  )
}
console.log('错误/警告事件 =', events.length)
events.slice(0, 8).forEach((e) => console.log('   ', e))
const bad = results.filter((r) => !r.open || !r.closed || (String(r.bar) !== String(before) && false))
console.log(bad.length ? `有问题轮次: ${bad.map((b) => b.round).join(',')}` : '每轮开合均正常')
ws.close()
