/*
 * 视觉巡检的 CDP 客户端与通用操作：连接主窗、点击/等待、悬停、截图、主题切换。
 * 从 baseline.mjs 抽出，状态编排留在 baseline 与 baseline-states-* 模块。
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import { fingerprintPng } from './visualFingerprint.mjs'

/**
 * @param {{ outDir: string }} options
 */
export async function createBaselineHelpers({ outDir }) {
  fs.mkdirSync(outDir, { recursive: true })

  const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
  const page = list.find((t) => t.type === 'page' && String(t.url).includes('5173'))
  // 固定基础视口：基线不再依赖录制机的窗口尺寸与系统缩放；DPR 1.5 与本地基线一致。
  const BASE_VIEWPORT = { width: 1080, height: 722, deviceScaleFactor: 1.5, mobile: false }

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
  await send('Emulation.setDeviceMetricsOverride', BASE_VIEWPORT)
  await ev('window.focus()')
  await new Promise((r) => setTimeout(r, 250))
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
    const audio = document.querySelector('audio')
    // 只看标题会把“恢复现场失败、只剩标题”的坏状态也当成有曲目，后续舞台和
    // 播放条基线就会把错误提示一起拍进去。必须同时确认没有播放错误、时长已就绪。
    const err = !!document.querySelector('.nav-err')
    const ready = !!audio && Number.isFinite(audio.duration) && audio.duration > 0
    return !!title && !title.includes('未播放') && !!document.querySelector('.bar-cover-btn') && !err && ready
  })()`)
  }

  // 没有当前曲目时点封面不会展开舞台；单击曲库第一行只播放、不打开舞台，
  // 避免双击行触发的 playThenStage 绕过 toggleStage，留下没有几何的透明舞台。
  async function ensureCurrentTrack() {
    if (await hasCurrentTrack()) return true
    const clicked = await ev(`(() => {
    const row = document.querySelector('.track-row')
    if (!row) return false
    const hit = row.querySelector('.track-row-hit') || row
    hit.click()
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

  /** @param {string} name @param {{ send: (method: string, params?: unknown) => Promise<any>, ev: (expr: string) => Promise<any> }} [client] */
  async function capture(name, client = main, clip = null, animationAt = null) {
    // 光标闪烁不受 caret-color 控制在截图里仍会留下 1px 黑线；截图期间把输入框
    // 临时设为 readonly（焦点与焦点环不受影响），拍完立即恢复，保证基线与输入内容无关。
    await client.ev(`(() => {
      window.__probeReadonlyRestore = []
      for (const el of document.querySelectorAll('input, textarea')) {
        window.__probeReadonlyRestore.push([el, el.readOnly])
        el.readOnly = true
      }
      return true
    })()`)
    try {
      // 动画相位不交给“等它自己停”：有限动画直接 finish 到终态，无限循环
      // （骨架 shimmer、旋转指示）暂停在 0ms。s20 需要中间帧时传 animationAt=180。
      await client.ev(`(() => {
      const at = ${animationAt == null ? 'null' : Number(animationAt)}
      for (const a of document.getAnimations()) {
        try {
          const end = a.effect?.getComputedTiming?.().endTime
          if (at !== null) {
            a.pause()
            a.currentTime = at
          } else if (!Number.isFinite(end)) {
            a.pause()
            a.currentTime = 0
          } else {
            a.finish()
          }
        } catch (_) {
          // 已结束或不可控的动画跳过，不影响其余状态
        }
      }
      return document.getAnimations().length
    })()`)
      // 等画面稳定：连续三张 hash 相同才落盘。只连拍两张时，合成器偶发的一帧
      // 相位漂移也会被当成稳定；三张能把这类“假稳定”筛掉。
      let prev = null
      let same = 0
      for (let i = 0; i < 8; i++) {
        await sleep(260)
        const a = await client.send(
          'Page.captureScreenshot',
          clip ? { format: 'png', clip } : { format: 'png' },
        )
        const buf = Buffer.from(a.result.data, 'base64')
        const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)
        if (prev && prev.hash === hash) same += 1
        else same = 0
        if (same >= 2) {
          fs.writeFileSync(`${outDir}/${name}.png`, prev.buf)
          console.log(name, hash, prev.buf.length, 'stable')
          return { name, hash, bytes: prev.buf.length, ...fingerprintPng(prev.buf) }
        }
        prev = { hash, buf }
      }
      fs.writeFileSync(`${outDir}/${name}.png`, prev.buf)
      console.log(name, prev.hash, prev.buf.length, 'UNSTABLE')
      return { name, hash: prev.hash, bytes: prev.buf.length, ...fingerprintPng(prev.buf) }
    } finally {
      await client.ev(`(() => {
        for (const [el, ro] of window.__probeReadonlyRestore || []) el.readOnly = ro
        window.__probeReadonlyRestore = null
        return true
      })()`)
    }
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

  // 19 高 DPI：同一布局在 deviceScaleFactor=2 下的栅格化结果
  async function applyHidpi() {
    await send('Emulation.setDeviceMetricsOverride', {
      width: 810,
      height: 542,
      deviceScaleFactor: 2,
      mobile: false,
    })
  }
  async function applyBaseViewport() {
    await send('Emulation.setDeviceMetricsOverride', BASE_VIEWPORT)
  }
  const hasSheet = () => ev('!!document.querySelector(".stage-sheet")')

  return {
    main,
    send,
    ev,
    sleep,
    connect,
    clickRect,
    clickNav,
    clickSel,
    clickTextIn,
    waitFor,
    waitForFn,
    hasCurrentTrack,
    ensureCurrentTrack,
    openStage,
    setTheme,
    capture,
    pressEscape,
    rightClickSel,
    runSearch,
    hoverSel,
    applyHidpi,
    applyBaseViewport,
    hasSheet,
  }
}
