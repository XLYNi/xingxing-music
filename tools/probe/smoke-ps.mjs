/*
 * 播放设置弹层冒烟：开 → 关（Esc）→ 开 → 点遮罩，验证 closePlayerSettings 改成 useCallback 后
 * 退场动画仍走完、面板确实卸载，键盘 effect 拿到的不是过期闭包。
 */
import fs from 'node:fs'

const outDir = '_probe/ps-smoke'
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
const shot = async (name) => {
  const a = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(`${outDir}/${name}.png`, Buffer.from(a.result.data, 'base64'))
}
const clickSel = async (sel) => {
  const r = await ev(
    `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left + b.width/2), Math.round(b.top + b.height/2)] })()`,
  )
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 })
  }
  return true
}
const key = async (k, code, vk) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk })
}
const state = () =>
  ev(`(() => {
  const pop = document.querySelector('.player-settings-pop')
  return { open: !!pop, vis: pop ? getComputedStyle(pop).opacity : null, pe: pop ? getComputedStyle(pop).pointerEvents : null }
})()`)

// 归位到库页
await clickSel('.side-nav .nav-item:nth-child(1)')
await sleep(600)

const clickMaskCorner = async () => {
  // 遮罩铺满全屏，正中落在面板上会点到面板本身；取左上角附近一定落在遮罩空白处
  const r = await ev(
    `(() => { const e = document.querySelector('.ctx-mask'); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left + 40), Math.round(b.top + 60)] })()`,
  )
  if (!r) return false
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 })
  }
  return true
}

console.log('open via click =', await clickSel('.bar-icon-btn[aria-label="播放设置"]'))
await sleep(1000)
console.log('after open :', JSON.stringify(await state()))
await shot('1-open')

console.log('press Esc')
await key('Escape', 'Escape', 27)
await sleep(1200)
console.log('after Esc  :', JSON.stringify(await state()))
await shot('2-closed-esc')

console.log('open again =', await clickSel('.bar-icon-btn[aria-label="播放设置"]'))
await sleep(1000)
console.log('after open :', JSON.stringify(await state()))
console.log('click mask =', await clickMaskCorner())
await sleep(1200)
console.log('after mask :', JSON.stringify(await state()))
await shot('3-closed-mask')

ws.close()
