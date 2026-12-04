/*
 * 视觉巡检主状态 B：搜索/下载/歌单/历史/账号、确认与快捷键弹窗、
 * 悬停与焦点、高分屏、动画中间帧、深色主题、极端视口与可读性偏好。
 */
/**
 * @param {Record<string, any>} ctx
 */
export async function captureSecondaryStates(ctx) {
  const {
    shots,
    ev,
    send,
    sleep,
    capture,
    clickNav,
    clickSel,
    clickTextIn,
    waitFor,
    waitForFn,
    runSearch,
    hoverSel,
    applyHidpi,
    openStage,
    setTheme,
    pressEscape,
    main,
  } = ctx
  // 11 搜索页：全源结果、封面、来源筛选、搜索历史与“加载更多”。
  // 视觉 Electron 带 XINGXING_FIXTURE=1，主进程 lx-search 会返回固定的多来源
  // fixture；不依赖线上搜索的曲目数、封面 CDN 与分页，像素基线才是可复现的。
  await runSearch('Smoke Tone')
  await waitForFn(`document.querySelectorAll('.track-row').length >= 5`, 20000)
  await waitForFn(
    `[...document.querySelectorAll('.filter-row button')].some((e) => e.textContent.trim() === '落雪聚合')`,
    10000,
  )
  await sleep(900)
  // 搜索结果行会随封面/来源标签落位而上下移动；鼠标如果停在行上，hover 按钮
  // 会落到不同的一行，s11 就会拍出两种完全不同的右侧控件。拍前把指针移出列表。
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 })
  await sleep(300)
  shots.push(await capture('s11-search'))

  // 12-15 四个此前没有基线的页面：下载、歌单、最近播放、账号
  await clickNav('下载管理')
  await waitFor('.content-head', 5000)
  await sleep(700)
  shots.push(await capture('s12-downloads'))

  await clickNav('我的喜欢')
  await waitFor('.content-head', 5000)
  await sleep(700)
  shots.push(await capture('s13-playlist'))

  await clickNav('最近播放')
  await waitFor('.content-head', 5000)
  await sleep(700)
  shots.push(await capture('s14-history'))

  await clickNav('账号')
  await waitFor('.account-list', 5000)
  await sleep(700)
  shots.push(await capture('s15-account'))

  // 16 确认弹窗：播放队列的非空清空动作，检查遮罩、危险按钮与焦点陷阱
  await clickNav('播放队列')
  await waitFor('.content-head', 5000)
  await sleep(400)
  const clearQueue = await clickTextIn('.content-head', '清空队列')
  if (!clearQueue) throw new Error('播放队列没有「清空队列」，无法建立确认弹窗基线')
  const confirmReady = await waitFor('.confirm-modal', 4000)
  if (!confirmReady) throw new Error('确认弹窗没有展开')
  await sleep(500)
  shots.push(await capture('s16-confirm-dialog'))
  await clickSel('.confirm-actions .soft-btn')
  await sleep(400)

  // 33 快捷键弹窗：kbd 表格与分组标题，Shift+/ 打开
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', {
      type,
      key: '/',
      code: 'Slash',
      windowsVirtualKeyCode: 191,
      nativeVirtualKeyCode: 191,
      modifiers: 8,
    })
  }
  if (!(await waitFor('.shortcuts-modal', 4000))) throw new Error('快捷键弹窗没有展开')
  await sleep(500)
  shots.push(await capture('s33-shortcuts'))
  await pressEscape()
  await sleep(400)

  // 17-18 hover / focus：静态截图抓不到的状态，单独固定鼠标与焦点
  await clickNav('本地曲库')
  await waitFor('.track-row', 5000)
  await sleep(700)
  if (!(await hoverSel('.track-row'))) throw new Error('曲库没有可 hover 的曲目行')
  shots.push(await capture('s17-hover-track'))
  await ev(
    `(() => { const input = document.querySelector('.global-search input'); if (!input) return false; input.focus(); return document.activeElement === input })()`,
  )
  await sleep(400)
  shots.push(await capture('s18-focus-search'))

  await applyHidpi()
  // 尺寸切换后旧坐标可能落到侧栏项上，先把鼠标移出交互区再拍。
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 })
  await sleep(900)
  // Chromium 对 setDeviceMetricsOverride 的高度取整偶尔差 1 设备像素（1084/1083），
  // 那 1px 会把整屏内容顶下去、块级差值直接爆阈值。要求连续两次拿到同一尺寸再收，
  // 尺寸一直在跳就报错——宁可让门响亮地失败，也不要悄悄把漂移写进基线。
  let hidpiShot = null
  let lastSize = ''
  for (let attempt = 0; attempt < 6; attempt++) {
    hidpiShot = await capture('s19-hidpi-library')
    const size = `${hidpiShot.width}x${hidpiShot.height}`
    if (size === lastSize) break
    if (lastSize) console.warn(`s19 尺寸不稳定 ${lastSize} → ${size}，重设视口后重拍`)
    lastSize = size
    hidpiShot = null
    await applyHidpi()
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 })
    await sleep(900)
  }
  if (!hidpiShot) throw new Error(`s19 视口尺寸持续抖动：最后两次 ${lastSize} / 已放弃`)
  if (hidpiShot.width !== 1620) throw new Error(`s19 宽度异常：${hidpiShot.width}`)
  // 2 倍 DPR 只改变栅格密度；侧栏胶囊的几何已经由 NavLiquid 收敛时精确落位，
  // 连续两次干净巡检 s19 逐像素一致，不再给它单状态块级豁免。
  shots.push(hidpiShot)
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(700)

  // 20 动画中间态：所有 Web Animation 暂停在 180ms，固定舞台展开过程中的一帧
  if (!(await openStage())) throw new Error('无法展开舞台，不能建立动画中间态基线')
  await sleep(120)
  await ev(`document.getAnimations().forEach((a) => { try { a.pause(); a.currentTime = 180 } catch (_) {} })`)
  await sleep(200)
  shots.push(await capture('s20-stage-mid-animation', main, null, 180))
  await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
  await clickTextIn('.stage-sheet', '收起')
  await sleep(1200)

  // 深色巡检：token 计算值相等不代表逐屏没有漏底；库页、舞台、设置页各拍一张。
  await setTheme('dark')
  console.log('nav library dark =', await clickNav('本地曲库'))
  await sleep(900)
  await waitFor('.side-nav')
  const d1 = await capture('d1-library-dark')
  shots.push(d1)

  if (!(await openStage())) throw new Error('深色模式下无法展开 .stage-sheet')
  if (!(await waitFor('.stage-disc', 3000))) throw new Error('深色舞台缺少 .stage-disc')
  shots.push(await capture('d2-stage-dark'))
  await clickTextIn('.stage-sheet', '收起')
  await sleep(1200)

  console.log('nav settings dark =', await clickNav('设置'))
  await waitFor('.settings-list', 5000)
  await sleep(600)
  shots.push(await capture('d3-settings-dark'))
  await setTheme('light')

  // 21-24 极端视口与可读性偏好：基线此前只覆盖默认视口 + 默认对比度，
  // 而 min()/clamp() 排版与 forced-colors 下的边界只有真的渲染出来才看得见。
  console.log('nav library extremes =', await clickNav('本地曲库'))
  await waitFor('.track-row', 5000)
  await sleep(700)

  await send('Emulation.setDeviceMetricsOverride', {
    width: 960,
    height: 600,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 })
  await sleep(900)
  shots.push(await capture('s21-tiny-library'))

  await send('Emulation.setDeviceMetricsOverride', {
    width: 1728,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await sleep(900)
  shots.push(await capture('s22-wide-library'))
  await send('Emulation.clearDeviceMetricsOverride')
  await sleep(700)

  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-contrast', value: 'more' }],
  })
  // 系统配色/对比度切换会重启动画时间线，暂停所有 WAAPI 再拍，避免相位飘进基线。
  await ev(`document.getAnimations().forEach((a) => { try { a.pause() } catch (_) {} })`)
  await sleep(900)
  shots.push(await capture('s23-contrast-more'))

  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  })
  await ev(`document.getAnimations().forEach((a) => { try { a.pause() } catch (_) {} })`)
  await sleep(1200)
  shots.push(await capture('s24-forced-colors'))
  await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
  await send('Emulation.setEmulatedMedia', { features: [] })
  await sleep(700)

  // 25-27 可读性偏好与极端视口此前只落在曲库页：设置页的玻璃分组、舞台的
  // 文字层与搜索页的结果列表各有独立的底色路径，各补一张，结论才不是单页的。
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  })
  console.log('nav settings forced =', await clickNav('设置'))
  await waitFor('.settings-list', 5000)
  // 先让页面入场动画跑完再冻结：入场途中 pause 会把某一帧的不透明度锁进基线，
  // 每次暂停的时刻不同，块级差值就会在 40 上下抖。
  await sleep(1500)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 })
  // 滚动位置与循环动画相位都要钉死：只 pause 会把"暂停那一刻"的相位写进基线，
  // 两次跑的相位不同，块级差值就在 40 上下打摆。循环动画统一回到 600ms。
  await ev(`(() => {
  const scroller = [...document.querySelectorAll('.content, .settings-list, main')]
    .find((e) => e.scrollHeight > e.clientHeight + 4)
  if (scroller) scroller.scrollTop = 0
  document.getAnimations().forEach((a) => {
    try {
      a.pause()
      if (a.effect?.getTiming?.().iterations === Infinity) a.currentTime = 600
    } catch (_) {}
  })
  return true
})()`)
  await sleep(600)
  // 设置页是唯一会滚动的强制配色页，覆盖式滚动条的淡入淡出由合成器驱动，
  // getAnimations() 抓不到，两次跑可能停在不同的透明度上（块级差 40~42）。
  // 侧栏「设置」那格的高亮胶囊同样是合成器侧的高光，冻结时刻差一点就 41~47。
  await ev(`(() => {
  const s = document.createElement('style')
  s.id = 'probe-freeze-chrome'
  s.textContent = [
    '.content::-webkit-scrollbar, .settings-list::-webkit-scrollbar, main::-webkit-scrollbar { width: 0; height: 0 }',
  ].join('\n')
  document.head.appendChild(s)
  return true
})()`)
  await sleep(300)
  // 侧栏胶囊在 NavLiquid 收敛时会咬死到目标矩形，最终几何跨次一致；
  // 强制配色页不再需要单态块阈值豁免，与其余状态共用全局阈值。
  shots.push(await capture('s25-forced-colors-settings', main))
  await ev(`document.getElementById('probe-freeze-chrome')?.remove()`)
  await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
  await send('Emulation.setEmulatedMedia', { features: [] })
  await sleep(600)

  console.log('nav library forced stage =', await clickNav('本地曲库'))
  await waitFor('.track-row', 5000)
  if (!(await openStage())) throw new Error('无法展开舞台，不能建立强制配色舞台基线')
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  })
  await sleep(1600)
  await ev(`document.getAnimations().forEach((a) => { try { a.pause() } catch (_) {} })`)
  await sleep(600)
  shots.push(await capture('s26-forced-colors-stage'))
  await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
  await send('Emulation.setEmulatedMedia', { features: [] })
  await clickTextIn('.stage-sheet', '收起')
  await sleep(1300)

  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-contrast', value: 'more' }],
  })
  await runSearch('Smoke Tone')
  await waitForFn(`document.querySelectorAll('.track-row').length >= 5`, 20000)
  await ev(`document.getAnimations().forEach((a) => { try { a.pause() } catch (_) {} })`)
  await sleep(900)
  shots.push(await capture('s27-contrast-more-search'))
  await ev(`document.getAnimations().forEach((a) => { try { a.play() } catch (_) {} })`)
  await send('Emulation.setEmulatedMedia', { features: [] })
  await sleep(600)
}
