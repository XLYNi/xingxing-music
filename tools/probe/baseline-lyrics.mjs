/*
 * 视觉巡检 · 桌面歌词：独立 BrowserWindow 的 CDP target，浅色与深色两态。
 */
/**
 * @param {Record<string, any>} ctx
 */
export async function captureLyricsStates(ctx) {
  const { shots, ev, sleep, capture, connect, clickNav } = ctx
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
    playing: false,
    index: 1,
    offset: 0,
    lines: [
      { text: '夜色落在玻璃上', time: 0, end: 5 },
      { text: '让光慢慢流过去', trans: 'Let the light drift by', time: 5, end: 10 },
      { text: '把星星留在掌心', time: 10, end: 15 },
    ],
  })`)
    await sleep(900)
    // 浅色与深色是同一内容层的两套可读性 token，都要被基线实际覆盖。
    shots.push(await capture('l1-lyrics-light', lyrics))
    await ev(`window.electronAPI?.lyrics?.update?.({
    title: 'Smoke Tone',
    theme: 'dark',
    playing: false,
    index: 1,
    offset: 0,
    lines: [
      { text: '夜色落在玻璃上', time: 0, end: 5 },
      { text: '让光慢慢流过去', trans: 'Let the light drift by', time: 5, end: 10 },
      { text: '把星星留在掌心', time: 10, end: 15 },
    ],
  })`)
    await sleep(500)
    shots.push(await capture('l2-lyrics-dark', lyrics))
    lyrics.ws.close()
    await ev('window.electronAPI?.lyrics?.close?.()')
    await sleep(500)
  }
}
