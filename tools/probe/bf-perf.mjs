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
const send = (m, p) =>
  new Promise((r) => {
    const id = ++seq
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method: m, params: p }))
  })
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
const ev = async (x) =>
  (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result
    ?.value
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// 稳定：若 stage 已开则先收起
await ev(
  `(() => { const b=[...document.querySelectorAll('.stage-back')][0]; if (document.querySelector('.stage-sheet') && b) b.click(); return 1 })()`,
)
await sleep(1200)
const styleId = 'probe-bf'
const setBF = (bf) =>
  ev(`(() => {
  let s=document.getElementById('${styleId}')
  if(!s){ s=document.createElement('style'); s.id='${styleId}'; document.head.appendChild(s) }
  s.textContent = ${JSON.stringify('.stage-sheet{ -webkit-backdrop-filter:')}+bf+${JSON.stringify(' !important; backdrop-filter:')}+bf+${JSON.stringify(' !important; }')}
  return s.textContent
})()`)
const openAndMeasure = async () => {
  const p = ev(`new Promise(res => {
    const t=[]; let last=performance.now(); const t0=last
    const b=document.querySelector('.bar-cover'); if(b) b.click()
    const tick=now=>{ t.push(now-last); last=now
      if(now-t0 < 1800) requestAnimationFrame(tick); else res(t) }
    requestAnimationFrame(tick)
  })`)
  const t = await p
  const sorted = [...t].sort((a, b) => a - b)
  const avg = t.reduce((a, b) => a + b, 0) / t.length
  return {
    n: t.length,
    avg: +avg.toFixed(2),
    p50: +sorted[Math.floor(t.length * 0.5)].toFixed(2),
    p95: +sorted[Math.floor(t.length * 0.95)].toFixed(2),
    max: +sorted[t.length - 1].toFixed(2),
  }
}
const closeStage = async () => {
  await ev(`(() => { const b=document.querySelector('.stage-back'); if(b) b.click(); return 1 })()`)
  await sleep(1400)
}

for (const bf of [
  'blur(26px) saturate(1.5)',
  'blur(56px) saturate(1.3) brightness(1.08)',
  'blur(36px) saturate(1.3) brightness(1.05)',
]) {
  console.log('=== bf', bf)
  console.log(setBF(bf))
  await closeStage()
  const r1 = await openAndMeasure()
  console.log('open ', JSON.stringify(r1))
  await closeStage()
  const r2 = await openAndMeasure()
  console.log('open2', JSON.stringify(r2))
  await closeStage()
}
await ev(`(() => { const s=document.getElementById('${styleId}'); if(s) s.remove(); return 1 })()`)
ws.close()
