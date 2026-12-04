/* 功能巡检：搜索 / 主题 / 透明度 / 播放控制 / 队列 / 歌词弹层，边点边收错误。只做无破坏操作：不删歌单、不删文件、不退出登录。 */
const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((t) => t.type === 'page' && String(t.url).includes('5173'))
const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
const pending = new Map()
const errs = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
    errs.push(
      'console.error ' +
        m.params.args
          .map((a) => a.value ?? a.description)
          .join(' | ')
          .slice(0, 300),
    )
  if (m.method === 'Runtime.exceptionThrown')
    errs.push('exception ' + (m.params.exceptionDetails.exception?.description || '').slice(0, 300))
})
const send = (m, p) =>
  new Promise((r) => {
    const id = ++seq
    pending.set(id, r)
    ws.send(JSON.stringify({ id, method: m, params: p }))
  })
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
await send('Runtime.enable')
const ev = async (x) =>
  (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result
    ?.value
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const clickSel = async (sel, idx = 0) => {
  const r = await ev(
    `(() => { const a = [...document.querySelectorAll(${JSON.stringify(sel)})]; const e = a[${idx}]; if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left + b.width/2), Math.round(b.top + b.height/2)] })()`,
  )
  if (!r) {
    console.log('  MISS', sel)
    return false
  }
  for (const t of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type: t, x: r[0], y: r[1], button: 'left', clickCount: 1 })
  await sleep(400)
  return true
}
const clickNav = async (name) => {
  const r = await ev(
    `(() => { const items=[...document.querySelectorAll('.side-nav .nav-item')]; const el=items.find(e=>e.textContent.trim()===${JSON.stringify(name)}); if(!el) return null; const b=el.getBoundingClientRect(); return [Math.round(b.left+b.width/2), Math.round(b.top+b.height/2)] })()`,
  )
  if (!r) {
    console.log('  MISS nav', name)
    return false
  }
  for (const t of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type: t, x: r[0], y: r[1], button: 'left', clickCount: 1 })
  await sleep(1200)
  return true
}
/* 按可见文字点按钮：这个工程里播放条上的小按钮大多没有 class，只有 aria-label 或文字 */
const clickText = async (text, scope = 'button') => {
  const r = await ev(
    `(() => { const arr=[...document.querySelectorAll(${JSON.stringify(scope)})]; const el=arr.find(e=>e.textContent.trim()===${JSON.stringify(text)}); if(!el) return null; const b=el.getBoundingClientRect(); return [Math.round(b.left+b.width/2), Math.round(b.top+b.height/2)] })()`,
  )
  if (!r) {
    console.log('  MISS text', text)
    return false
  }
  for (const t of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type: t, x: r[0], y: r[1], button: 'left', clickCount: 1 })
  await sleep(500)
  return true
}
const clickAria = async (label) => clickSel(`button[aria-label="${label}"]`)

const step = async (label, fn) => {
  const before = errs.length
  await fn()
  const added = errs.slice(before)
  console.log(`${label}: ${added.length ? 'ERR ' + added.join(' // ') : 'ok'}`)
}

// 1 搜索
await step('搜索「周杰伦」', async () => {
  const box = await ev(
    `(() => { const e=document.querySelector('input[placeholder*="搜索"]'); if(!e) return null; const b=e.getBoundingClientRect(); return [Math.round(b.left+b.width/2), Math.round(b.top+b.height/2)] })()`,
  )
  if (!box) throw new Error('搜索框未找到')
  for (const t of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type: t, x: box[0], y: box[1], button: 'left', clickCount: 1 })
  await send('Input.insertText', { text: '周杰伦' })
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
  })
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
  })
  await sleep(3000)
  console.log(
    '  结果行数 =',
    await ev(`document.querySelectorAll('.search-result-row, .song-row, .track-row').length`),
    ' 提示 =',
    await ev(`document.querySelector('.search-notice')?.textContent || ''`),
  )
})

// 2 队列页 + 点一行（行是 .track-row，不是 .queue-row）
await clickNav('播放队列')
await step('队列页点一行', async () => {
  console.log('  行数 =', await ev(`document.querySelectorAll('.queue-list .track-row').length`))
  await clickSel('.queue-list .track-row .track-row-hit', 0)
  await sleep(300)
})

// 3 播放页里的「换歌词」弹层（.lyric-modal 就是这个对话框）
await step('打开播放页 → 换歌词弹层 → Esc 关闭', async () => {
  await clickSel('.bar-cover')
  await sleep(1600)
  if (!(await ev(`!!document.querySelector('.stage-sheet')`))) {
    console.log('  播放页没打开，跳过')
    return
  }
  const ok = await clickText('换歌词', '.stage-sheet button')
  if (!ok) return
  await sleep(1000)
  console.log('  打开后 =', await ev(`!!document.querySelector('.lyric-modal')`))
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`)
  await ev(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`)
  await sleep(1000)
  console.log('  关闭后 =', await ev(`!!document.querySelector('.lyric-modal')`))
  await clickText('收起', '.stage-sheet button')
  await sleep(1400)
  console.log('  已收起 =', !(await ev(`!!document.querySelector('.stage-sheet')`)))
})

// 4 主题与透明度（主题按钮没有 class，只有「浅色」「深色」两个文字）
await clickNav('设置')
await step('切深色再切回浅色', async () => {
  const before = await ev(`document.documentElement.dataset.theme`)
  await clickText('深色')
  await sleep(900)
  const mid = await ev(`document.documentElement.dataset.theme`)
  console.log('  theme', before, '->', mid)
  await clickText('浅色')
  await sleep(900)
  console.log('  回到', await ev(`document.documentElement.dataset.theme`))
})
await step('切换降低透明度再切回', async () => {
  const on = () => ev(`document.documentElement.dataset.transparency || ''`)
  const before = await on()
  await clickSel('.switch')
  await sleep(800)
  console.log('  transparency', JSON.stringify(before), '->', JSON.stringify(await on()))
  await clickSel('.switch')
  await sleep(800)
  console.log('  回到', JSON.stringify(await on()))
})

// 5 播放控制（上一曲/下一曲没有 class，靠 aria-label）
await step('播放/暂停/下一首', async () => {
  await clickSel('.controls .play-btn')
  await sleep(1500)
  console.log(
    '  状态 =',
    await ev(`document.querySelector('.controls .play-btn')?.getAttribute('aria-label')`),
  )
  await clickSel('.controls .play-btn')
  await sleep(800)
  await clickAria('下一曲')
  await sleep(1200)
  console.log(
    '  当前曲 =',
    await ev(`document.querySelector('.bar-info .title, .bar-info')?.textContent?.slice(0,30)`),
  )
})

console.log('\n=== 错误汇总:', errs.length === 0 ? '无' : errs.length + ' 条')
;[...new Set(errs)].slice(0, 20).forEach((x) => console.log('- ' + x))
ws.close()
