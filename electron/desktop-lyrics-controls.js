// 桌面歌词窗 · 控件状态：锁定/置顶/设置菜单开合与交互状态同步。
function syncInteractionState() {
  try {
    window.lyricsAPI?.setInteractionState?.({ locked, menuOpen, scale })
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
  lockBtn.title = locked ? '解锁歌词位置' : '锁定歌词位置'
  lockBtn.setAttribute('aria-label', lockBtn.title)
  // 锁定时收起控制条和菜单，只留歌词与悬停解锁浮标
  // 窗口完全穿透，只有中央解锁胶囊这一小块接管鼠标，否则锁死后再也解不开。
  document.body.classList.toggle('is-locked', locked)
  if (locked) {
    setMenu(false)
    const active = /** @type {HTMLElement | null} */ (document.activeElement)
    if (active && (controls.contains(active) || active === closeBtn)) active.blur()
  } else if (document.activeElement === unlockBtn) {
    unlockBtn.blur()
  }
  // CSS 只把控制条压成透明；锁定时必须真正移出 Tab 顺序，否则键盘还能摸到看不见的按钮。
  controls.inert = locked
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
  pin = !!v
  try {
    window.lyricsAPI.setPin?.(pin)
  } catch {
    // 预览环境没有原生 API 时只保留本地状态
  }
  if (persist) savePrefs({ pin })
}

function markMenuClosed() {
  if (!menuOpen) return
  menuOpen = false
  settingsBtn.setAttribute('aria-expanded', 'false')
  syncInteractionState()
}

/** 齿轮在窗口内的位置；菜单浮窗按它定位。 */
function menuAnchor() {
  const r = settingsBtn.getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
}

/*
 * 窗口因为换句/字号变化而收放时，齿轮会跟着窗口右边缘移动。
 * 菜单已经开着就只把新锚点送过去，让主进程重新贴到齿轮右下；
 * 不重新 show/focus，避免每换一句菜单都抢一次焦点。
 */
function refreshMenuAnchor() {
  if (!menuOpen) return
  try {
    const p = window.lyricsAPI?.openSettingsMenu?.(menuAnchor())
    if (p && typeof p.catch === 'function') p.catch(() => {})
  } catch {
    // 预览环境没有原生桥时忽略
  }
}

/**
 * 设置菜单是独立浮窗：这里只把齿轮的位置交给主进程，不再为了塞下菜单去改歌词窗尺寸。
 * 开合不会移动歌词，也不会把歌词窗撑高。
 * @param {boolean} open
 */
function setMenu(open) {
  if (menuOpen === !!open) return
  if (open) {
    menuOpen = true
    settingsBtn.setAttribute('aria-expanded', 'true')
    try {
      const p = window.lyricsAPI.openSettingsMenu?.(menuAnchor())
      if (p && typeof p.then === 'function') {
        p.then((ok) => {
          if (!ok) markMenuClosed()
        }).catch(() => markMenuClosed())
      }
    } catch {
      markMenuClosed()
    }
    syncInteractionState()
  } else {
    try {
      window.lyricsAPI.closeSettingsMenu?.()
    } catch {
      // 预览环境没有原生桥时只关本地状态
    }
    markMenuClosed()
  }
}

// 菜单被主进程关掉（点桌面其它地方、Escape、切锁定）时，把齿轮的展开态收回。
window.lyricsAPI.onMenuClosed?.(() => markMenuClosed())
