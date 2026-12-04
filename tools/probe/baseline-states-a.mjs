/*
 * 视觉巡检主状态 A：曲库/舞台/页面导航，以及弹层、右键菜单、窄窗等前 10 组状态。
 */
/**
 * @param {Record<string, any>} ctx
 */
export async function captureMainStates(ctx) {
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
    ensureCurrentTrack,
    openStage,
    rightClickSel,
    hasSheet,
  } = ctx
  if (await hasSheet()) {
    await clickTextIn('.stage-sheet', '收起')
  }
  // 每次先回到「本地曲库」：应用会记住上次所在页面，不归位两版就不是同一个起点。
  // 必须等侧栏挂载后再点：启动慢时点空会丢掉这次真实鼠标手势，后面的程序化点歌
  // 可能被 Chromium 当成无用户激活而拒绝自动播放。
  await waitFor('.side-nav', 10000)
  console.log('nav reset =', await clickNav('本地曲库'))
  await sleep(1200)
  await waitFor('.side-nav')

  // 舞台基线必须有当前曲目；否则点封面只会停在曲库页，s2 与 s1 会得到同一张图。
  const hasTrack = await ensureCurrentTrack()
  console.log('current track =', hasTrack)
  if (!hasTrack) throw new Error('本地曲库没有可播放曲目，无法建立 stage/disc 基线')
  // 恢复现场失败时页面会留一条 .nav-err；把它拍进基线等于把偶发错误当成设计。
  if (await ev('!!document.querySelector(".nav-err")'))
    throw new Error('播放错误提示未清除，拒绝建立视觉基线')

  // 先暂停：播放中每秒时间与进度都在变，截图就不可能逐像素一致
  {
    const playing = await ev(
      `(() => { const b = document.querySelector('.controls .play-btn'); return b ? (b.getAttribute('aria-label') || '') : '' })()`,
    )
    if (playing.includes('暂停') || playing.includes('pause')) {
      console.log('pause =', await clickSel('.controls .play-btn'))
      await sleep(400)
    }
  }
  // 暂停只冻结时间，不保证进度归零；上一次自动恢复可能已经走到 0.1–0.4s，
  // 进度旋钮会停在不同的像素上。截图前统一回到 0，避免把启动时序写进基线。
  const reset = await ev(`(() => {
    const audio = document.querySelector('audio')
    if (!audio) return false
    audio.pause()
    try { audio.currentTime = 0 } catch { return false }
    return true
  })()`)
  console.log('reset =', reset)
  await sleep(250)
  // 暂停后唱片还有一阶惯性，等它收住再拍，避免把旋转相位带进基线。
  await sleep(3200)
  const s1 = await capture('s1-library')
  shots.push(s1)

  if (!(await openStage())) throw new Error('点击播放条封面后没有展开 .stage-sheet')
  if (!(await waitFor('.stage-disc', 3000))) throw new Error('舞台已展开但缺少 .stage-disc')
  const s2 = await capture('s2-stage')
  shots.push(s2)
  if (s2.hash === s1.hash) throw new Error('s2-stage 与 s1-library 哈希相同，舞台截图没有反映展开状态')

  await clickTextIn('.stage-sheet', '收起')
  await sleep(1800)
  shots.push(await capture('s3-closed'))

  console.log('nav settings =', await clickNav('设置'))
  shots.push(await capture('s4-settings'))

  console.log('nav queue =', await clickNav('播放队列'))
  shots.push(await capture('s5-queue'))

  console.log('nav library =', await clickNav('本地曲库'))
  shots.push(await capture('s6-library-back'))

  // 7 网易云页：入口卡 / 场景卡这一簇只在线上音源页渲染，库页看不出来
  console.log('nav netease =', await clickNav('网易云'))
  await waitFor('.scenario-card, .entry-cover, .src-card', 8000)
  await sleep(900)
  shots.push(await capture('s7-netease'))

  // 28-30 三个在线音源页：落雪/QQ/汽水的入口卡与场景卡结构不同，不能只拍网易云
  for (const [name, navText] of [
    ['s28-lx-source', '落雪聚合'],
    ['s29-qq-source', 'QQ 音乐'],
    ['s30-qishui-source', '汽水音乐'],
  ]) {
    console.log(`nav ${name} =`, await clickNav(navText))
    await waitFor('.entry-card, .scenario-card, .src-card, .content-head', 8000)
    await sleep(1600)
    // 音源页的部分卡片依赖线上接口，骨架 shimmer 会一直动；截图前把骨架动画停住，
    // 只冻结动画、不改布局，像素基线才可复现。
    await ev(
      `[...document.querySelectorAll('.sk-cover, .sk-line, .sk-title, .sk-sub')].forEach((e) => { e.style.animation = 'none' })`,
    )
    await sleep(500)
    shots.push(await capture(name))
  }

  // 8 播放设置弹层：玻璃口袋、滑杆和分段胶囊只在展开时出现
  console.log('nav library popover =', await clickNav('本地曲库'))
  await sleep(700)
  const popoverOpen = await clickSel('.bar-icon-btn[aria-label="播放设置"]')
  const popoverReady = popoverOpen && (await waitFor('.player-settings-pop', 4000))
  if (!popoverReady) throw new Error('播放设置弹层没有展开，无法建立 popover 基线')
  await sleep(700)
  shots.push(await capture('s8-player-popover'))
  // 播放设置是独立 modal（Escape 不负责关闭），必须点它自己的关闭键。
  // 这里用 DOM click 而不是坐标点击：弹层上方还有 ps-blob/ps-rim 两层装饰 SVG，
  // 坐标点击可能落到遮罩上，遮罩的 pointerdown/up 判定不成立，弹层就会一直留着
  // 吃掉下一步右键。DOM click 直接触发按钮的 React onClick，语义与用户点击一致。
  const popoverClosed = await ev(`(() => {
  const btn = document.querySelector('.player-settings-pop .modal-close')
  if (!btn) return false
  btn.click()
  return true
})()`)
  if (!popoverClosed) throw new Error('播放设置弹层没有关闭按钮')
  await waitForFn(`!document.querySelector('.player-settings-pop')`, 3000)
  await sleep(300)

  // 9 右键菜单：portal 到 body 的独立功能玻璃，不能被主列表裁切。
  // 点位取行中心（右键仍落在行内命中层上），菜单跟随指针，锚在行上才不会随命中层尺寸漂移。
  const menuOpened = await rightClickSel('.track-row')
  const menuReady = menuOpened && (await waitFor('.ctx-menu', 4000))
  if (!menuReady) throw new Error('右键菜单没有展开，无法建立 context menu 基线')
  await sleep(500)
  shots.push(await capture('s9-context-menu'))

  // 31-32 右键 → 加入歌单 → 新建歌单：两层弹层的遮罩、列表与底部动作
  if (!(await clickTextIn('.ctx-menu', '加入歌单'))) throw new Error('右键菜单没有「加入歌单」')
  await waitFor('.pl-dialog[aria-label="加入歌单"]', 4000)
  await sleep(500)
  shots.push(await capture('s31-add-playlist'))
  if (!(await clickTextIn('.pl-dialog[aria-label="加入歌单"]', '新建歌单')))
    throw new Error('没有「新建歌单」入口')
  await waitFor('.pl-dialog[aria-label="新建歌单"]', 4000)
  await sleep(500)
  shots.push(await capture('s32-create-playlist'))
  await ev(`document.querySelector('.pl-dialog[aria-label="新建歌单"] .modal-close')?.click()`)
  await sleep(350)
  await ev(`document.querySelector('.pl-dialog[aria-label="加入歌单"] .modal-close')?.click()`)
  await sleep(450)

  // 10 窄窗：900px 触发 max-width:980px 的窄布局，检查侧栏/播放条/内容区重排
  await send('Emulation.setDeviceMetricsOverride', {
    width: 900,
    height: 700,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await sleep(900)
  shots.push(await capture('s10-narrow-library'))
  await send('Emulation.clearDeviceMetricsOverride')
}
