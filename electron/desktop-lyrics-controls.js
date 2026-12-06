// 桌面歌词窗 · 控件状态：锁定/置顶/排版/配色/菜单与交互状态同步。
function syncInteractionState() {
  try {
    window.lyricsAPI?.setInteractionState?.({ locked, menuOpen })
  } catch {
    // 预览环境没有原生桥时忽略
  }
}

/* 锁定状态只在本次打开期间有效：歌词窗每次加载都会先回到解锁态（见 applyPrefs 的首次引导），
   运行中用户切锁定则照常生效并写入设置，所以设置页的开关不会失灵。 */
/** @param {unknown} v @param {boolean} [persist] */
function setLocked(v, persist = true) {
  locked = !!v
  lockBtn.setAttribute('aria-pressed', locked ? 'true' : 'false')
  lockRow.setAttribute('aria-pressed', locked ? 'true' : 'false')
  lockBtn.title = locked ? '解锁歌词位置' : '锁定歌词位置'
  lockBtn.setAttribute('aria-label', lockBtn.title)
  // 锁定时收起控制条和菜单，只留歌词与悬停解锁浮标
  // 窗口完全穿透，只有中央解锁胶囊这一小块接管鼠标，否则锁死后再也解不开。
  document.body.classList.toggle('is-locked', locked)
  if (locked) {
    setMenu(false)
    const active = /** @type {HTMLElement | null} */ (document.activeElement)
    if (active && (controls.contains(active) || menu.contains(active) || active === closeBtn)) active.blur()
  } else if (document.activeElement === unlockBtn) {
    unlockBtn.blur()
  }
  // CSS 只把控制条压成透明；锁定时必须真正移出 Tab 顺序，否则键盘还能摸到看不见的按钮。
  controls.inert = locked
  // 解锁后如果菜单仍是关闭态，也不能把“关闭菜单”的 inert 一起解除。
  menu.inert = locked || !menuOpen
  closeBtn.inert = locked
  // 解锁胶囊是锁死状态下唯一接管鼠标的入口，任何时候都不能 inert，否则锁上就再也解不开
  unlockBtn.inert = false
  unlockBtn.setAttribute('aria-hidden', locked ? 'false' : 'true')
  unlockBtn.tabIndex = locked ? 0 : -1
  fitWindow()
  syncInteractionState()
  if (persist) savePrefs({ locked })
}

/** @param {unknown} v @param {boolean} [persist] */
function setPin(v, persist = true) {
  if (!pinRow) return
  pin = !!v
  pinRow.setAttribute('aria-pressed', pin ? 'true' : 'false')
  pinRow.title = pin ? '当前总在最前' : '已取消总在最前'
  try {
    window.lyricsAPI.setPin?.(pin)
  } catch {
    // 预览环境没有原生 API 时只保留本地状态
  }
  if (persist) savePrefs({ pin })
}

/** @param {string | undefined} v */
function setLayout(v) {
  if (!v || !LAYOUTS.includes(v)) return
  layout = v
  applyLayout()
  // 单行/居中/交错要算的句子不同，宽度得跟着重算。
  fitWindow()
  savePrefs({ layout })
}

/** @param {string | undefined} v */
function setPalette(v) {
  if (!v || !PALETTES[v]) return
  palette = v
  applyPalette()
  savePrefs({ palette })
}

/** @param {boolean} open */
function setMenu(open) {
  menuOpen = !!open
  document.body.classList.toggle('menu-open', menuOpen)
  settingsBtn.setAttribute('aria-expanded', menuOpen ? 'true' : 'false')
  menu.setAttribute('aria-hidden', menuOpen ? 'false' : 'true')
  // 只设 aria-hidden 不会移出 Tab 顺序：关闭的菜单必须 inert。
  menu.inert = !menuOpen
  if (!menuOpen && menu.contains(document.activeElement)) settingsBtn.focus()
  fitWindow()
  // 菜单一展开就让主进程整窗接管鼠标，否则点菜单外会穿透，菜单收不起来。
  syncInteractionState()
}
