// 桌面歌词窗 · 输入与启动：菜单/缩放/滚轮、窗口拖动与初始化。
const cmdButtons = /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll('[data-cmd]')))
cmdButtons.forEach((btn) => {
  btn.addEventListener('click', () => window.lyricsAPI.command(btn.dataset.cmd))
})
settingsBtn.addEventListener('click', (e) => {
  e.stopPropagation()
  setMenu(!menuOpen)
})
fontDownMenu.addEventListener('click', () => {
  if (fontLevel > -2) {
    fontLevel--
    applyFont()
    savePrefs({ fontLevel })
  }
})
fontUpMenu.addEventListener('click', () => {
  if (fontLevel < 4) {
    fontLevel++
    applyFont()
    savePrefs({ fontLevel })
  }
})
/* 面板里的缩放行：给"不知道能滚滚轮"的人一个看得见的入口，和滚轮走同一个 applyScalePatch。 */
byId('scaleDownMenu').addEventListener('click', () => applyScalePatch(scale - 0.05))
byId('scaleUpMenu').addEventListener('click', () => applyScalePatch(scale + 0.05))
/* 整体缩放：Ctrl+滚轮直接改 scale（一档 5%），与字号档位相乘。锁定时整窗穿透、收不到滚轮事件，所以设置页也放了一条相同的滑杆。 */
/** @param {number} next */
function applyScalePatch(next) {
  const v = Math.round(Math.min(2, Math.max(0.7, Number(next) || scale)) * 100) / 100
  if (v === scale) return
  scale = v
  applyScale()
  savePrefs({ scale })
  showScaleHud()
}
/* 缩放的即时回执：透明窗里"变大一圈"很容易被当成错觉，中间闪一下百分比，确认是这个手势生效了，而不是窗后面那个窗口在动。 */
let hudEl = /** @type {HTMLElement | null} */ (null)
let hudTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null)
function showScaleHud() {
  if (!hudEl) {
    hudEl = document.createElement('div')
    hudEl.id = 'scale-hud'
    document.body.appendChild(hudEl)
  }
  hudEl.textContent = Math.round(scale * 100) + '%'
  hudEl.classList.add('is-on')
  if (hudTimer) clearTimeout(hudTimer)
  hudTimer = setTimeout(() => {
    if (hudEl) hudEl.classList.remove('is-on')
  }, 720)
}
/* 滚轮直接缩放：桌面歌词窗里没有可滚动的内容，没必要非按着 Ctrl 才能调。触控板连发的是小 delta，累计够 40 才算一档，免得一划冲到顶。 */
let wheelAcc = 0
window.addEventListener(
  'wheel',
  (e) => {
    if (menuOpen) return
    e.preventDefault()
    if (!e.deltaY) return
    wheelAcc += e.deltaY
    if (Math.abs(wheelAcc) < 40) return
    const dir = wheelAcc < 0 ? 1 : -1
    wheelAcc = 0
    applyScalePatch(scale + dir * 0.05)
  },
  { passive: false },
)

lockBtn.addEventListener('click', () => setLocked(!locked))
lockRow.addEventListener('click', () => setLocked(!locked))
unlockBtn.addEventListener('click', () => setLocked(false))
if (pinRow) pinRow.addEventListener('click', () => setPin(!pin))
const layoutButtons = /** @type {HTMLElement[]} */ (Array.from(layoutSeg.querySelectorAll('[data-layout]')))
layoutButtons.forEach((el) => {
  el.addEventListener('click', () => setLayout(el.dataset.layout))
})
const paletteButtons = /** @type {HTMLElement[]} */ (
  Array.from(paletteSwatches.querySelectorAll('[data-palette]'))
)
paletteButtons.forEach((el) => {
  el.addEventListener('click', () => setPalette(el.dataset.palette))
})
closeBtn.addEventListener('click', () => window.lyricsAPI.close())
closeBottom.addEventListener('click', () => window.lyricsAPI.close())

// 未锁定时整窗都能拖动；不再交给系统 drag region，而是按住后让主进程跟着鼠标移动窗口。
// 拖动结束后窗口位置由主进程落盘；这里只负责按下/松手和指针捕获。
let dragPointerId = /** @type {number | null} */ (null)
let dragOriginX = 0
let dragOriginY = 0
/*
 * 按下后先不进入拖动。单击（切歌、暂停、聚焦窗口）如果立刻 setDragging：
 * 歌词块会被钉宽、view 改成左对齐、控制条和关闭钮重新换算 left/top，松手又全部还原，
 * 这一来一回的两帧布局变化就是“点一下闪一下”。位移超过阈值才正式开始拖。
 */
const DRAG_START_DISTANCE = 4
/* 拖动期间停掉逐字 rAF：透明窗移动本来就要重合成整块，再叠一层 60fps 文字样式写入，在中低端机器上就是肉眼可见的掉帧。松手后按同一时钟续上，进度包会再校准。 */
/** @param {boolean} v */
function setDragging(v) {
  if (dragging === !!v) return
  dragging = !!v
  document.body.classList.toggle('is-dragging', dragging)
  /*
   * 拖动中窗口会被系统一点点改大（1.5 倍 DPI 上实测 6 段来回宽了 48px）。歌词块是 width:100%，窗口一变宽它就跟着变宽：右对齐的下一句一路往右滑，
   * 左对齐的当前句不动——看上去就是"越拖两句离得越远，松手又回原位"。这里把歌词块钉在按下那一刻的宽度，并临时改成左对齐，窗口再变也不动排版；控制条是 fixed 居中，跟着窗口变宽会右移，一并钉住中心。
   */
  const pairEl = /** @type {HTMLElement | null} */ (view.querySelector('.pair'))
  if (dragging) {
    if (pairEl) pairEl.style.width = Math.round(pairEl.getBoundingClientRect().width) + 'px'
    view.style.alignItems = 'flex-start'
    /*
     * 控制条和关闭钮在拖动期间由 CSS 整条藏掉（body.is-dragging），
     * 不再需要把它们的位置换算成 left/top 钉住——那一步本身就会让它们闪一帧。
     */
  } else {
    if (pairEl) pairEl.style.width = ''
    view.style.alignItems = ''
  }
  if (dragging) {
    stopCharClock()
  } else if (clockPlaying && charEls && !paintRaf && !document.hidden) {
    paintRaf = requestAnimationFrame(tickChars)
  }
}
/** @param {Event} [e] */
function endWindowDrag(e) {
  if (dragPointerId === null) return
  // 只认发起这次按下的指针；另一个手指抬起不能替它收尾。
  const pid = e && 'pointerId' in e ? Number(e.pointerId) : NaN
  if (Number.isFinite(pid) && pid !== dragPointerId) return
  const id = dragPointerId
  dragPointerId = null
  if (!dragging) {
    // 单击：没有真正开始拖动，尺寸、对齐、控制条都没改过，直接放掉指针即可。
    // 这里绝不能走 dragEnd + forceFit：fitLine 会把字号重排一遍，正是那一下闪。
    try {
      if (document.body.hasPointerCapture(id)) document.body.releasePointerCapture(id)
    } catch {
      // 指针已释放或窗口已失焦时无需处理
    }
    return
  }
  /* 先让主进程收尾、把被系统撑大的尺寸改回按下时的值，再摘掉钉住的样式：顺序反了会有一帧在"撑大的窗口"里按居中排，字和条一起横跳一下。 */
  try {
    window.lyricsAPI.dragEnd?.()
  } catch {
    // 预览环境没有原生桥时忽略
  }
  setDragging(false)
  // 拖动中挂起的换句在这里补一帧，再按新文字对齐一次尺寸。
  if (pendingData) {
    const d = pendingData
    pendingData = null
    render(d)
  }
  try {
    if (document.body.hasPointerCapture(id)) document.body.releasePointerCapture(id)
  } catch {
    // 指针已释放或窗口已失焦时无需处理
  }
  forceFit()
}
/** @param {PointerEvent} e */
function startWindowDrag(e) {
  if (locked || menuOpen || e.button !== 0 || dragPointerId !== null) return
  if (e.target instanceof Element && e.target.closest('button')) return
  e.preventDefault()
  dragPointerId = e.pointerId
  dragOriginX = e.clientX
  dragOriginY = e.clientY
  try {
    document.body.setPointerCapture(e.pointerId)
  } catch {
    // 捕获失败仍可拖动，主进程按光标位移移动窗口
  }
}
/** 位移过阈值才真正进入拖动：单击（点歌、暂停、聚焦）不再触发任何布局重排。 */
/** @param {PointerEvent} e */
function moveWindowDrag(e) {
  if (dragPointerId === null || e.pointerId !== dragPointerId || dragging) return
  const dx = e.clientX - dragOriginX
  const dy = e.clientY - dragOriginY
  if (dx * dx + dy * dy < DRAG_START_DISTANCE * DRAG_START_DISTANCE) return
  setDragging(true)
  try {
    window.lyricsAPI.dragStart?.()
  } catch {
    // 预览环境没有原生桥时忽略
  }
}
document.body.addEventListener('pointerdown', startWindowDrag)
document.body.addEventListener('pointermove', moveWindowDrag)
document.body.addEventListener('pointerup', endWindowDrag)
document.body.addEventListener('pointercancel', endWindowDrag)
document.body.addEventListener('lostpointercapture', endWindowDrag)
window.addEventListener('pointerup', endWindowDrag)
window.addEventListener('blur', endWindowDrag)

document.addEventListener('pointerdown', (e) => {
  if (!menuOpen) return
  const target = /** @type {Node | null} */ (e.target)
  if (!target) return
  if (menu.contains(target) || settingsBtn.contains(target)) return
  setMenu(false)
})
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menuOpen) {
    e.preventDefault()
    setMenu(false)
  }
})

// 首次打开、窗口重载、或从菜单切换模式，都以主进程里的偏好为准（设置页改的是同一份）。
applyPalette()
applyLayout()
applyFont()
applyOpacity()
// 锁定状态不跨会话记忆：每次打开都从未锁定开始（首次引导在 applyPrefs 里，不写设置）。
setLocked(false, false)
setPin(pin, false)
view.innerHTML = '<div class="empty"><h3>桌面歌词</h3><p>等待歌词 · 未锁定时拖动窗口移动位置</p></div>'
window.lyricsAPI.onSettings?.((prefs) => applyPrefs(prefs))
loadPrefs()

// 窗口被最小化/切到后台时暂停逐字动画，回到前台按当前时钟续上，避免隐藏窗口仍以 60fps 跑 paintChars 与逐字样式写入。
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopCharClock()
  } else if (clockPlaying && charEls && !paintRaf) {
    tickChars()
  }
})
