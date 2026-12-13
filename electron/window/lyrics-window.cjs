/*
 * 桌面歌词浮窗：创建/关闭、位置记忆、主进程跟随光标拖动、点击穿透轮询、浮窗命令转发。点击穿透只放行功能层：顶部拖动带、控制条，以及锁定时中央的解锁胶囊。未锁定时整窗正常接收鼠标；只有锁定后才穿透，
 * 把歌词和空白区放给下层窗口。
 */
const { BrowserWindow, screen } = require('electron')
const { dataFile } = require('../data-path.cjs')
const { writeFileAtomic, writeFileAtomicAsync } = require('../lib/atomic-write.cjs')
const { createLyricsDragState, stepLyricsDrag } = require('../lib/lyrics-drag.cjs')
const { errorMessage } = require('../lib/errors.cjs')

const LYRICS_CLICK_BAND_H = 44 // 控制条/底部留白的高度；锁定态的解锁胶囊落在这条带里
/* 设置菜单是独立浮窗：它不属于歌词窗，可以盖到歌词窗外面的桌面上，开合也不改歌词窗尺寸。 */
const LYRICS_MENU_W = 288
const LYRICS_MENU_H = 208
/* 窗口不再常驻 800×190 的固定画布：渲染层按当前歌词实测文字尺寸后回报，这里只负责夹到工作区。初始值只用于第一帧和“还没量到内容”的兜底。 */
const LYRICS_W = 640
const LYRICS_H = 132
/* 上下限跟着整体缩放留余量：缩放拉到 200% 时一句长词也要能整句放下，到顶再靠渲染层逐档缩字兜底。下限只防“量成 0”。 */
const LYRICS_MIN_W = 240
const LYRICS_MIN_H = 80
const LYRICS_MAX_W = 1500
const LYRICS_MAX_H = 700

/**
 * @param {{
 *   getMainWindow: () => import('electron').BrowserWindow | null,
 *   isMainContentSender: (event: import('electron').IpcMainEvent | import('electron').IpcMainInvokeEvent) => boolean,
 *   lyricsPreloadPath: string,
 *   lyricsHtmlPath: string,
 *   lyricsMenuPreloadPath: string,
 *   lyricsMenuHtmlPath: string,
 * }} options
 */
function createLyricsWindowModule({
  getMainWindow,
  isMainContentSender,
  lyricsPreloadPath,
  lyricsHtmlPath,
  lyricsMenuPreloadPath,
  lyricsMenuHtmlPath,
}) {
  const LYRICS_POS_FILE = dataFile('lyrics-position.json')
  /** @type {import('electron').BrowserWindow | null} */
  let lyricsWindow = null
  /** @type {import('electron').BrowserWindow | null} */
  let lyricsMenuWindow = null
  /** 菜单位置的锚点：齿轮按钮在歌词窗里的矩形（CSS/DIP 坐标）。 */
  /** @type {{ left: number, top: number, right: number, bottom: number } | null} */
  let lyricsMenuAnchor = null
  /** @type {unknown} */
  /** @type {Record<string, unknown>|null} */
  let lastLyricsData = null // 缓存最近一次歌词数据，窗口加载完成后补推，避免首帧空白
  /** @type {NodeJS.Timeout | null} */
  let lyricsHoverTimer = null // 主进程轮询穿透定时器
  let lyricsHovered = false // 鼠标是否在歌词窗内（决定控制条浮出）
  /** 鼠标是否落在窗口顶部条带：锁定态只有这里浮出「解锁」胶囊，平时收起，避免一枚浮标常驻桌面。 */
  let lyricsNearUnlock = false
  let lyricsInteractive = false // 当前是否处于"可交互"状态（功能层命中）
  let lyricsLocked = false // 歌词位置是否锁定（锁定后只留中央解锁胶囊）
  // 渲染层整体缩放；锁定态底部解锁胶囊的点击带要按它一起放大/缩小，不能固定 44px。
  let lyricsScale = 1
  /** @type {ReturnType<typeof createLyricsDragState> | null} */
  let lyricsDragState = null // 顶部拖动带正在拖动时的起始窗口/鼠标位置
  /*
   * 窗口横向锚点（DIP）：记的是“贴住的那条边”，不是中心。换句/缩放改宽度时只向另一侧收放，
   * 贴住的那条边在屏幕上不动——贴到屏幕左边就一直是 0，贴到右边就一直贴着右边。
   * 用固定锚点而不是每次从当前 bounds 反推，后者每改一次尺寸都会把舍入误差
   * （1.5× DPI 下取整不是整数）累计进去，连滚几档滚轮窗口就会往一侧跑。
   */
  /** @type {number | null} */
  let lyricsAnchorX = null
  /** @type {'left' | 'right'} */
  let lyricsAnchorEdge = 'left'
  /*
   * 纵向锚定的是“歌词文字的顶边”（DIP），不是窗口顶边：锁定态顶部要给解锁胶囊留 40px、
   * 非锁定只留 14px，按窗口顶边钉住就会把整块字推下去（解锁再推回来）。按文字顶边钉住后，
   * 窗口自己在背后让位，字在屏幕上不动；菜单展开加高也走同一条规则。
   * 以前直接用当前 bounds.y 夹取，贴在下半屏时还会逐句往上爬，这里一并修掉。
   */
  /** @type {number | null} */
  let lyricsAnchorContentY = null
  /** @type {number} */
  let lyricsLastContentTop = 0
  /** @type {NodeJS.Timeout | null} */
  let lyricsDragTimer = null
  /** @type {NodeJS.Timeout | null} */
  let lyricsPosTimer = null

  /** @returns {{ x: number, y: number, width?: number, height?: number } | null} */
  function readLyricsPos() {
    try {
      const p = /** @type {{ x?: number, y?: number, width?: number, height?: number }} */ (
        JSON.parse(require('fs').readFileSync(LYRICS_POS_FILE, 'utf8'))
      )
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null
      /** @type {{ x: number, y: number, width?: number, height?: number }} */
      const out = { x: Number(p.x), y: Number(p.y) }
      // 旧版本只存 x/y；新版本带上窗口宽高，重开时才能先按真实宽度落位，
      // 避免固定 640 宽把贴右的窗口在首帧向左挤一段。
      if (Number.isFinite(p.width) && Number(p.width) > 0) out.width = Number(p.width)
      if (Number.isFinite(p.height) && Number(p.height) > 0) out.height = Number(p.height)
      return out
    } catch {}
    return null
  }

  function writeLyricsPos(/** @type {boolean} */ sync = false) {
    if (!lyricsWindow || lyricsWindow.isDestroyed()) return
    const b = lyricsWindow.getBounds()
    const text = JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height })
    // 拖动过程中 200ms 合并一次，走异步原子写；只有松手/关闭这类必须
    // 立刻落盘的路径才同步写，避免每次移动都阻塞主进程。
    if (sync) writeFileAtomic(LYRICS_POS_FILE, text)
    else writeFileAtomicAsync(LYRICS_POS_FILE, text).catch(() => {})
  }

  /*
   * 'moved' 在拖动期间每帧都来，不能每帧写盘；200ms 合并一次，关闭前必须强制落一次
   * （'close' 时窗口还活着，'closed' 时 getBounds 已经取不到）。
   */
  function saveLyricsPos(/** @type {boolean} */ immediate = false) {
    if (immediate) {
      if (lyricsPosTimer) {
        clearTimeout(lyricsPosTimer)
        lyricsPosTimer = null
      }
      writeLyricsPos(true)
      return
    }
    if (lyricsPosTimer) return
    lyricsPosTimer = setTimeout(() => {
      lyricsPosTimer = null
      writeLyricsPos(false)
    }, 200)
  }

  function endLyricsDrag() {
    if (lyricsDragTimer) {
      clearInterval(lyricsDragTimer)
      lyricsDragTimer = null
    }
    const wasDragging = !!lyricsDragState
    const keepW = lyricsDragState?.width
    const keepH = lyricsDragState?.height
    lyricsDragState = null
    // 拖动过程只 setPosition（见下），落位后把尺寸再钉一次：Windows 跨 DPI 显示器拖动时，单独移动偶发把透明窗撑大一圈，松手这一下补回来。
    if (wasDragging && lyricsWindow && !lyricsWindow.isDestroyed() && keepW && keepH) {
      const b = lyricsWindow.getBounds()
      if (b.width !== keepW || b.height !== keepH) {
        try {
          // 横向按“中心”补回，不按左边缘：拖动中窗口被系统撑大时，左边缘不动会让
          // 整块字的视觉中心偏掉，缩回后重新按中心贴合就会横跳一下。
          const centerX = b.x + b.width / 2
          lyricsWindow.setBounds({
            x: Math.round(centerX - keepW / 2),
            y: b.y,
            width: keepW,
            height: keepH,
          })
        } catch {}
      }
      // 锚点按"改回尺寸之后"的边界算：拖动中被撑大过的话，用旧边界算会多算半个差值。
      // 贴住哪条边就钉哪条边：贴右（右缘顶到工作区右边）钉右缘，其余一律钉左缘。
      const fixed = lyricsWindow.getBounds()
      const wa = screen.getDisplayMatching(fixed).workArea
      if (fixed.x + fixed.width >= wa.x + wa.width - 2) {
        lyricsAnchorEdge = 'right'
        lyricsAnchorX = fixed.x + fixed.width
      } else {
        lyricsAnchorEdge = 'left'
        lyricsAnchorX = fixed.x
      }
      // 落位后按“窗口顶 + 当前文字偏移”重记文字锚点，下一句换行/锁定都从新位置起算。
      lyricsAnchorContentY = fixed.y + lyricsLastContentTop
    }
    if (wasDragging) saveLyricsPos(true)
  }

  // 透明无边框窗在 Windows 上靠 -webkit-app-region 拖动并不可靠，且点击穿透后
  // 只有锁定态才穿透；这里改成主进程跟随系统光标移动窗口，避免拖动带失效。
  function startLyricsDrag() {
    if (!lyricsWindow || lyricsWindow.isDestroyed()) return
    endLyricsDrag()
    const b = lyricsWindow.getBounds()
    const pt = screen.getCursorScreenPoint()
    // 工作区只在按下时算一次：每帧查显示器在跨屏拖动时既抖又慢。
    const wa = screen.getDisplayNearestPoint(pt).workArea
    lyricsDragState = createLyricsDragState({ bounds: b, cursor: pt, workArea: wa })
    lyricsHovered = true
    lyricsInteractive = true
    lyricsWindow.setIgnoreMouseEvents(false, { forward: true })
    // 8ms 一拍：165Hz 屏上光标每 6ms 一个位置，16ms 采样等于最多落后两帧，拖快时手感就是"窗口黏在光标后面"。窗口只在位置真的变了才移动。
    lyricsDragTimer = setInterval(() => {
      if (!lyricsWindow || lyricsWindow.isDestroyed() || !lyricsDragState) return endLyricsDrag()
      const s = lyricsDragState
      const p = screen.getCursorScreenPoint()
      const next = stepLyricsDrag(s, p)
      lyricsDragState = next.state
      if (!next.moved) return
      // 尺寸一起带上：只调 setPosition 时，1.5 倍 DPI 上窗口会在拖动中一段段变宽
      // （实测 6 段来回 +48px），松手再被 fit 缩回。带上按下时的尺寸，系统没有
      // resize 可做，窗口大小在整段拖动里保持不变。
      lyricsWindow.setBounds({
        x: next.x,
        y: next.y,
        width: next.state.width,
        height: next.state.height,
      })
    }, 8)
  }

  // 桌面歌词“点击穿透”的命中判定。
  // 穿透态下渲染层收不到 mousemove，因此由主进程轮询鼠标屏幕坐标：- 未锁定：整窗接管鼠标（歌词、空白、顶部控制条都可交互，QQ 音乐也是锁住才穿透）
  // - 锁定时：只有中央解锁胶囊可点，其余全部穿透
  //   - 设置菜单展开：整窗暂时接管，点菜单外面能收起。
  function startLyricsHoverWatch() {
    stopLyricsHoverWatch()
    const tick = () => {
      if (!lyricsWindow || lyricsWindow.isDestroyed()) return stopLyricsHoverWatch()
      if (lyricsWindow.isMinimized() || !lyricsWindow.isVisible()) {
        lyricsHoverTimer = setTimeout(tick, 240)
        return
      }
      // 拖动时窗口跟着光标走，不能再按旧的“鼠标是否在窗内”把窗口切回穿透。
      // 拖动期间把巡检间隔放到 120ms：主进程这一拍的主要开销是移动窗口本身，30ms 一次的 getBounds + getCursorScreenPoint 会和拖动定时器抢事件循环。
      if (lyricsDragState) {
        lyricsHoverTimer = setTimeout(tick, 120)
        return
      }
      const b = lyricsWindow.getBounds()
      const pt = screen.getCursorScreenPoint()
      const inWindow = pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height
      const localX = pt.x - b.x
      const localY = pt.y - b.y
      // 解锁胶囊挂在窗口底部（控制条收起后那条留白正好空着），所以命中区也走底部中央。
      // 命中带高度必须跟 CSS 的 44px * scale 对齐，否则放大到 200% 时胶囊上半截点不到。
      const scaleNow = Number.isFinite(lyricsScale) ? Math.min(2, Math.max(0.7, lyricsScale)) : 1
      const bandH = Math.min(b.height, Math.max(24, Math.round(LYRICS_CLICK_BAND_H * scaleNow)))
      const inBottomBand = inWindow && localY >= b.height - bandH && localY <= b.height
      // 宽约 64px，留一圈命中余量，手指不用压在胶囊上也能点到；余量同样随 scale 放大。
      const unlockHalfW = Math.round(72 * scaleNow)
      const inUnlock = lyricsLocked && inBottomBand && Math.abs(localX - b.width / 2) <= unlockHalfW
      // 浮出范围比可点范围宽：整条底部带都算「靠近」，用户不用精确压到中央才看得见入口。
      const nearUnlock = inBottomBand
      // 解锁时整窗始终接管鼠标，不等鼠标进入窗口的轮询，避免快速点进来第一下漏给下层
      // 锁住后才把正文和空白区放给下层窗口，只留中央解锁胶囊。
      const interactive = !lyricsLocked || (inWindow && inUnlock)

      let hoverChanged = false
      if (inWindow !== lyricsHovered) {
        lyricsHovered = inWindow
        hoverChanged = true
      }
      if (nearUnlock !== lyricsNearUnlock) {
        lyricsNearUnlock = nearUnlock
        hoverChanged = true
      }
      if (interactive !== lyricsInteractive) {
        lyricsInteractive = interactive
        lyricsWindow.setIgnoreMouseEvents(!interactive, { forward: true })
        hoverChanged = true
      }
      // over 决定控制条浮出，nearUnlock 决定解锁胶囊浮出，interactive 决定窗口是否接管鼠标；一次包发完，避免连发两包。
      if (hoverChanged) {
        lyricsWindow.webContents.send('desktop-lyrics-hover', {
          over: lyricsHovered,
          interactive: lyricsInteractive,
          nearUnlock: lyricsNearUnlock,
        })
      }
      // 未命中窗口时慢一点巡检；进入窗口后要快速判离，避免控制条/穿透状态滞后。
      // 锁定态再提一档到 16ms：整窗只剩中央胶囊接管鼠标，慢一拍手快的第一次点击就被穿透吃掉了。
      lyricsHoverTimer = setTimeout(tick, lyricsLocked ? 16 : inWindow ? 30 : 60)
    }
    lyricsHoverTimer = setTimeout(tick, 60)
  }

  function stopLyricsHoverWatch() {
    if (lyricsHoverTimer) {
      clearTimeout(lyricsHoverTimer)
      lyricsHoverTimer = null
    }
    lyricsInteractive = false
    lyricsHovered = false
    lyricsNearUnlock = false
  }

  /** @param {import('electron').IpcMainEvent} event */
  function isMenuSender(event) {
    return (
      !!lyricsMenuWindow && !lyricsMenuWindow.isDestroyed() && event?.sender === lyricsMenuWindow.webContents
    )
  }

  function notifyLyricsMenuClosed() {
    if (lyricsWindow && !lyricsWindow.isDestroyed()) {
      lyricsWindow.webContents.send('desktop-lyrics-menu-closed')
    }
  }

  /*
   * 菜单浮窗的位置：齿轮右下方 8px，右边放不下就翻到齿轮左侧，底下放不下就翻到齿轮上方。
   * 歌词窗本身一动不动——这正是它和旧的内嵌菜单最大的区别：开设置不再把歌词顶上去或撑大窗口。
   */
  /** @param {number} w @param {number} h */
  function placeLyricsMenu(w, h) {
    const win = lyricsMenuWindow
    const lw = lyricsWindow
    const a = lyricsMenuAnchor
    if (!win || win.isDestroyed() || !lw || lw.isDestroyed() || !a) return
    const lb = lw.getBounds()
    const wa = screen.getDisplayMatching(lb).workArea
    const width = Math.min(Math.max(Math.round(w), 200), wa.width)
    const height = Math.min(Math.max(Math.round(h), 80), wa.height)
    const gap = 8
    // 和 QQ 一样：菜单贴在齿轮正下方，右边缘与齿轮右边缘对齐；
    // 贴右边界放不下就整体左移，贴底放不下就翻到齿轮上方。
    let x = lb.x + a.right - width
    let y = lb.y + a.bottom + gap
    if (x + width > wa.x + wa.width) x = wa.x + wa.width - width
    if (x < wa.x) x = wa.x
    if (y + height > wa.y + wa.height) y = lb.y + a.top - height - gap
    x = Math.min(Math.max(Math.round(x), wa.x), wa.x + wa.width - width)
    y = Math.min(Math.max(Math.round(y), wa.y), wa.y + wa.height - height)
    const b = win.getBounds()
    if (b.x === x && b.y === y && b.width === width && b.height === height) return
    win.setBounds({ x, y, width, height })
  }

  let lyricsMenuNotifyOnClose = true

  /** @param {boolean} [notify] */
  function closeLyricsMenu(notify = true) {
    const win = lyricsMenuWindow
    if (!win || win.isDestroyed()) {
      lyricsMenuWindow = null
      if (notify) notifyLyricsMenuClosed()
      return
    }
    lyricsMenuNotifyOnClose = notify
    lyricsMenuWindow = null
    win.destroy()
    if (notify) notifyLyricsMenuClosed()
  }

  /** @param {{ left: number, top: number, right: number, bottom: number }} anchor */
  function openLyricsMenu(anchor) {
    if (!lyricsWindow || lyricsWindow.isDestroyed()) return false
    lyricsMenuAnchor = anchor
    const existing = lyricsMenuWindow
    if (existing && !existing.isDestroyed()) {
      const b = existing.getBounds()
      placeLyricsMenu(b.width, b.height)
      // 换句/缩放时渲染层会补新锚点，这里只挪位置，不再 show/focus 抢焦点。
      return true
    }
    const lb = lyricsWindow.getBounds()
    const wa = screen.getDisplayMatching(lb).workArea
    const width = Math.min(LYRICS_MENU_W, wa.width)
    const height = Math.min(LYRICS_MENU_H, wa.height)
    const win = new BrowserWindow({
      width,
      height,
      x: wa.x,
      y: wa.y,
      parent: lyricsWindow,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: lyricsMenuPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    lyricsMenuWindow = win
    lyricsMenuNotifyOnClose = true
    const menuUrl = 'app://lyrics/' + lyricsMenuHtmlPath.replace(/^.*[\\/]/, '')
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event, url) => {
      if (url !== menuUrl) event.preventDefault()
    })
    /*
     * 透明浮窗 show/focus 的头一两帧会先收到一次 blur（焦点从无到有），
     * 直接按 blur 关窗会让菜单刚出现就自己消失。收到 blur 先等一拍，
     * 真失焦（点到桌面/主窗）才关；期间重新获得焦点就取消。
     */
    let blurTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null)
    win.once('ready-to-show', () => {
      if (!lyricsMenuWindow || lyricsMenuWindow !== win || win.isDestroyed()) return
      const b = win.getBounds()
      placeLyricsMenu(b.width, b.height)
      win.show()
      win.focus()
    })
    win.on('focus', () => {
      if (blurTimer) {
        clearTimeout(blurTimer)
        blurTimer = null
      }
    })
    win.on('blur', () => {
      if (win.isDestroyed()) return
      // 打开 DevTools 调试菜单时不因为焦点跑到 DevTools 就自动收起来。
      if (win.webContents.isDevToolsOpened()) return
      if (blurTimer) clearTimeout(blurTimer)
      blurTimer = setTimeout(() => {
        blurTimer = null
        if (win.isDestroyed() || win.isFocused()) return
        closeLyricsMenu(true)
      }, 160)
    })
    win.on('closed', () => {
      if (lyricsMenuWindow === win) lyricsMenuWindow = null
      if (lyricsMenuNotifyOnClose) notifyLyricsMenuClosed()
    })
    void win.loadURL(menuUrl).catch((err) => {
      console.warn('[lyrics-window] 加载桌面歌词设置菜单失败:', errorMessage(err))
    })
    return true
  }

  function createLyricsWindow() {
    if (lyricsWindow && !lyricsWindow.isDestroyed()) {
      lyricsWindow.show()
      startLyricsHoverWatch()
      return
    }
    // 默认落在主显示器工作区中上部（不贴边），并做 workArea 夹取，避免上次坐标来自已拔掉的副屏 / 负坐标导致歌词窗开到屏幕外找不着。
    // 首帧尺寸优先用上次保存的真实宽高：固定拿 640 宽去夹贴右的坐标，会把窗口先向左挤一段，首包 fit 后再也回不到右缘。
    const wa = screen.getPrimaryDisplay().workArea
    const saved = readLyricsPos()
    const savedW = saved && Number.isFinite(saved.width) ? Number(saved.width) : LYRICS_W
    const savedH = saved && Number.isFinite(saved.height) ? Number(saved.height) : LYRICS_H
    const initW = Math.max(LYRICS_MIN_W, Math.min(Math.round(savedW), LYRICS_MAX_W, wa.width))
    const initH = Math.max(LYRICS_MIN_H, Math.min(Math.round(savedH), LYRICS_MAX_H, wa.height))
    const rawX = saved && Number.isFinite(saved.x) ? saved.x : Math.round(wa.x + (wa.width - initW) / 2)
    const rawY = saved && Number.isFinite(saved.y) ? saved.y : Math.round(wa.y + 80)
    const pos = {
      x: Math.min(Math.max(rawX, wa.x), wa.x + wa.width - initW),
      y: Math.min(Math.max(rawY, wa.y), wa.y + wa.height - initH),
    }
    // 上次是贴右的：宽度由初始 640 回到真实 386 时钉住右缘，而不是钉左缘。
    // 旧存档没有 width 时仍可用 rawX + 默认宽判断，贴右的窗口会落在工作区右缘之外。
    const startsAtRight = pos.x + initW >= wa.x + wa.width - 2
    lyricsWindow = new BrowserWindow({
      width: initW,
      height: initH,
      minWidth: LYRICS_MIN_W,
      minHeight: LYRICS_MIN_H,
      ...pos,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      // 尺寸跟着文字走，手动拖边会和自适应打架；这里关掉，位置仍可拖。
      resizable: false,
      minimizable: false,
      maximizable: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: lyricsPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    lyricsLocked = false
    lyricsScale = 1
    // 必须走 app:// 而不是 file://：打包后 fuse 关掉了 file 协议的额外特权，
    // loadFile 读 asar 内的 html 会直接 ERR_FILE_NOT_FOUND，窗口留在屏上却是一片空白。
    const lyricsUrl = 'app://lyrics/' + lyricsHtmlPath.replace(/^.*[\\/]/, '')
    void lyricsWindow.loadURL(lyricsUrl).catch((err) => {
      console.warn('[lyrics-window] 加载桌面歌词页失败:', errorMessage(err))
    })
    // 首次贴合的横向锚点：上次贴右就钉右缘，其余钉左缘；之后只在拖动结束时更新。
    lyricsAnchorEdge = startsAtRight ? 'right' : 'left'
    lyricsAnchorX = startsAtRight ? wa.x + wa.width : pos.x
    // 文字锚点等第一包 fit 拿到真实 contentTop 再定，避免用建窗时的默认留白算偏。
    lyricsAnchorContentY = null
    lyricsLastContentTop = 0
    // 整体缩放由渲染层的 --s 控制（Ctrl+滚轮自己接管并 preventDefault），这里把 Chromium 自带的视觉缩放钉死，避免两层缩放叠加把布局算乱。
    lyricsWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {})
    // 桌面歌词窗只应播放本地页面：禁止开新窗、禁止导航到任何外部地址
    lyricsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    lyricsWindow.webContents.on('will-navigate', (event, url) => {
      if (url !== lyricsUrl) event.preventDefault()
    })
    // loadFile 是异步的，首次开启那一帧页面还没注册监听，直接在 open 时 send 会丢。
    // 等 did-finish-load 后把缓存数据补推一次，保证第一帧就有歌词。
    // 用 on 而不是 once：窗口重载（Ctrl+R / 崩溃恢复）后会再次触发，若不重推就是一片空白
    lyricsWindow.webContents.on('did-finish-load', () => {
      if (!lyricsWindow || lyricsWindow.isDestroyed()) return
      // transparent+穿透切换的时序偶发把窗口高度压成一条（innerHeight 132 但窗口 ~37）。
      // 页面加载完成后按当前尺寸再钉一次；只有被压扁时才回到兜底高度。
      const cur = lyricsWindow.getBounds()
      if (cur.height < LYRICS_MIN_H || cur.width < LYRICS_MIN_W) {
        lyricsWindow.setContentSize(Math.max(cur.width, LYRICS_W), Math.max(cur.height, LYRICS_H))
      } else {
        lyricsWindow.setContentSize(cur.width, cur.height)
      }
      // 一包歌词都没收到时也要推占位：空 lines 的页面什么都不画，transparent 窗
      // 在用户眼里就是一块透明的空气——看起来像"点了没反应"。
      lyricsWindow.webContents.send(
        'desktop-lyrics-data',
        lastLyricsData || {
          lines: [],
          index: -1,
          time: 0,
          offset: 0,
          title: '桌面歌词',
          artist: '等待播放',
          playing: false,
          // 窗口刚开、渲染层还没推数据，语义是加载中而不是「没有歌词」
          loading: true,
        },
      )
      // 重载后把当前鼠标状态补推一次：页面已注册监听，但主进程的定时器只在状态变化时发。
      lyricsWindow.webContents.send('desktop-lyrics-hover', {
        over: lyricsHovered,
        interactive: lyricsInteractive,
      })
    })
    // 未锁定时整窗先接管鼠标；只有锁住后才由 hover 巡检逐块切开穿透区。
    lyricsWindow.setIgnoreMouseEvents(false, { forward: true })
    lyricsWindow.setAlwaysOnTop(true, 'screen-saver')
    // 拖动期间每帧都会触发 moved；位置在松手时统一落盘，避免拖动中反复原子写文件抢主线程。
    lyricsWindow.on('moved', () => {
      if (lyricsDragState) return
      saveLyricsPos()
    }) // 合并写（200ms）
    lyricsWindow.on('close', () => saveLyricsPos(true)) // 关窗前窗口还活着，强制落一次
    lyricsWindow.on('closed', () => {
      stopLyricsHoverWatch()
      closeLyricsMenu(false)
      lyricsLocked = false
      lyricsWindow = null
    })
    startLyricsHoverWatch()
  }

  /** @param {import('electron').IpcMainEvent | import('electron').IpcMainInvokeEvent} event */
  function isLyricsSender(event) {
    const sender = event?.sender
    if (!sender) return false
    if (lyricsWindow && !lyricsWindow.isDestroyed() && sender === lyricsWindow.webContents) return true
    return !!lyricsMenuWindow && !lyricsMenuWindow.isDestroyed() && sender === lyricsMenuWindow.webContents
  }

  // 开/关都回执，渲染层不再“盲发”后把按钮点亮。
  function closeLyricsWindow() {
    // 必须 destroy 而非 hide——隐藏的窗口仍计入 window-all-closed，否则关掉主窗口后进程残留且无托盘入口，只能任务管理器结束。
    endLyricsDrag()
    stopLyricsHoverWatch()
    closeLyricsMenu(false)
    lyricsLocked = false
    const closing = lyricsWindow
    lyricsWindow = null
    // 先让 invoke 的回执发出去，下一拍再 destroy；否则歌词窗自己点关闭时，页面在 await 返回前就被销毁，promise 永远不落地。
    if (closing && !closing.isDestroyed())
      setTimeout(() => {
        if (!closing.isDestroyed()) closing.destroy()
      }, 120)
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('desktop-lyrics-hidden')
  }

  /** @param {import('electron').IpcMain} ipcMain */
  function register(ipcMain) {
    ipcMain.handle('desktop-lyrics-open', (event) => {
      if (!isMainContentSender(event)) return false
      try {
        createLyricsWindow()
        return true
      } catch (err) {
        // 建窗失败必须留痕：窗口可能已被部分创建，渲染层拿到 false 后就不会推歌词，
        // 看到的是一块永远透明的窗，且没有任何提示。
        console.warn('[lyrics-window] 创建桌面歌词窗失败:', errorMessage(err))
        return false
      }
    })
    ipcMain.handle('desktop-lyrics-close', (event) => {
      if (!isMainContentSender(event) && !isLyricsSender(event)) return false
      closeLyricsWindow()
      return true
    })
    // 齿轮菜单：歌词窗只负责把齿轮的屏幕位置交给主进程，菜单由独立浮窗渲染。
    ipcMain.handle(
      'desktop-lyrics-menu-open',
      (event, /** @type {{ anchor?: unknown }} */ { anchor } = {}) => {
        if (!isLyricsSender(event)) return false
        const a = /** @type {{ left?: unknown, top?: unknown, right?: unknown, bottom?: unknown }} */ (anchor)
        if (!a || typeof a !== 'object') return false
        const left = Number(a.left)
        const top = Number(a.top)
        const right = Number(a.right)
        const bottom = Number(a.bottom)
        if (![left, top, right, bottom].every((n) => Number.isFinite(n))) return false
        if (right <= left || bottom <= top) return false
        try {
          return openLyricsMenu({ left, top, right, bottom })
        } catch (err) {
          console.warn('[lyrics-window] 打开桌面歌词设置菜单失败:', errorMessage(err))
          return false
        }
      },
    )
    ipcMain.on('desktop-lyrics-menu-close', (event) => {
      if (!isLyricsSender(event)) return
      closeLyricsMenu(true)
    })
    // 菜单自己量完内容后回报尺寸：主进程只改菜单浮窗，不碰歌词窗。
    ipcMain.on(
      'desktop-lyrics-menu-fit',
      (event, /** @type {{ width?: unknown, height?: unknown }} */ { width, height } = {}) => {
        if (!isMenuSender(event)) return
        const w = Number(width)
        const h = Number(height)
        if (!Number.isFinite(w) || !Number.isFinite(h)) return
        placeLyricsMenu(w, h)
      },
    )
    ipcMain.on('desktop-lyrics-menu-close-lyrics', (event) => {
      if (!isMenuSender(event)) return
      closeLyricsWindow()
    })
    // 浮窗可能先从托盘/快捷键打开，主窗挂载时用它对齐开关状态；
    // 否则渲染层以为没开，useDesktopLyricsPush 一直不推数据，窗就是一块空白。
    ipcMain.handle('desktop-lyrics-is-open', (event) => {
      if (!isMainContentSender(event)) return false
      return !!lyricsWindow && !lyricsWindow.isDestroyed()
    })
    ipcMain.on('desktop-lyrics-update', (event, /** @type {{ data?: unknown }} */ { data } = {}) => {
      if (!isMainContentSender(event)) return
      // 渲染层只该送当前歌词的小对象；限制形状和体积，避免大 payload
      if (!data || typeof data !== 'object') return
      const payload = /** @type {Record<string, unknown>} */ (data)
      let text
      try {
        text = JSON.stringify(payload)
      } catch {
        return
      }
      if (!text) return
      // 带逐字时间轴的整份歌词很容易越过 256KB；超限时静默 return 会让浮窗整片空白，
      // 这里放宽到 2MB，真正丢弃时留一条 warn 以便定位。
      if (text.length > 2 * 1024 * 1024) {
        console.warn('[lyrics-window] 歌词包过大已丢弃:', text.length)
        return
      }
      lastLyricsData = payload
      if (lyricsWindow && !lyricsWindow.isDestroyed()) {
        lyricsWindow.webContents.send('desktop-lyrics-data', payload)
      }
    })
    ipcMain.on('desktop-lyrics-progress', (event, /** @type {{ data?: unknown }} */ { data } = {}) => {
      if (!isMainContentSender(event)) return
      if (lyricsWindow && !lyricsWindow.isDestroyed()) {
        lyricsWindow.webContents.send('desktop-lyrics-progress', data)
      }
    })
    // 歌词窗把锁定状态报给主进程：锁定后只留中央解锁胶囊可点，其余区域穿透。
    ipcMain.on(
      'desktop-lyrics-interaction',
      (
        event,
        /** @type {{ locked?: boolean, menuOpen?: boolean, scale?: number }} */ { locked, scale } = {},
      ) => {
        if (!isLyricsSender(event)) return
        lyricsLocked = !!locked
        const s = Number(scale)
        if (Number.isFinite(s)) lyricsScale = Math.min(2, Math.max(0.7, s))
      },
    )
    // 顶部拖动带不依赖系统 drag region：按下开始，松手结束；窗口移动由主进程按光标位移完成。
    ipcMain.on('desktop-lyrics-drag-start', (event) => {
      if (!isLyricsSender(event)) return
      startLyricsDrag()
    })
    ipcMain.on('desktop-lyrics-drag-end', (event) => {
      if (!isLyricsSender(event)) return
      endLyricsDrag()
      // 尺寸补完再让渲染层摘掉拖动中钉住的排版，否则它会先在“还没缩回去”的
      // 窗口宽度里重排一帧，等 setBounds 生效再排一帧，松手就是左右挪一下。
      event.sender.send('desktop-lyrics-drag-ended')
    })
    // 浮窗里的上一首/播放/下一首、歌词提前/延后只发命令，播放状态仍由主窗口持有；主进程只做转发。
    ipcMain.on('desktop-lyrics-command', (event, /** @type {{ cmd?: string }} */ { cmd } = {}) => {
      if (!isLyricsSender(event)) return
      if (!cmd || !['prev', 'next', 'toggle', 'offset-back', 'offset-forward'].includes(cmd)) return
      const mainWindow = getMainWindow()
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('desktop-lyrics-command', cmd)
      }
    })
    // 桌面歌词的“总在最前”开关：浮窗自己只存偏好，窗口层级仍由主进程管理。
    ipcMain.on('desktop-lyrics-pin', (event, /** @type {{ on?: unknown }} */ { on } = {}) => {
      const win = lyricsWindow
      if (!win || win.isDestroyed() || !isLyricsSender(event)) return
      win.setAlwaysOnTop(!!on, 'screen-saver')
    })
    // 歌词窗尺寸由渲染层实测后回报：高度包住当前双行（开菜单时临时加高），宽度包住这首歌最长的一句。主进程只做上下限与工作区夹取。
    ipcMain.on(
      'desktop-lyrics-fit',
      (
        event,
        /**
         * @type {{ width?: number|string, height?: number|string, contentTop?: number|string }}
         */
        { width, height, contentTop } = {},
      ) => {
        if (!isLyricsSender(event)) return
        if (!lyricsWindow || lyricsWindow.isDestroyed()) return
        // 拖动中不改尺寸：移动和 resize 同时进行会明显掉帧，松手后下一句歌词自然会再对齐一次。
        if (lyricsDragState) return
        const b = lyricsWindow.getBounds()
        const wa = screen.getDisplayMatching(b).workArea
        const maxW = Math.min(LYRICS_MAX_W, wa.width)
        const maxH = Math.min(LYRICS_MAX_H, wa.height)
        const w = Math.min(Math.max(Math.round(Number(width) || b.width), LYRICS_MIN_W), maxW)
        const h = Math.min(Math.max(Math.round(Number(height) || b.height), LYRICS_MIN_H), maxH)
        const topRaw = Number(contentTop)
        const top = Number.isFinite(topRaw) ? Math.max(0, Math.round(topRaw)) : lyricsLastContentTop
        lyricsLastContentTop = top
        /*
         * 贴哪边就钉哪边：换句改宽度时，钉住的左缘（或右缘）在屏幕上不动，只向另一侧收放。
         * 这样拖到屏幕左右两侧后再换句，贴住的那条边不会因为“围绕中心收放”又让开半个宽度差。
         * 锚点取固定值（拖动结束/新建时更新），不从当前 bounds 反推，避免逐次取整累积漂移。
         */
        const anchor =
          typeof lyricsAnchorX === 'number' && Number.isFinite(lyricsAnchorX)
            ? lyricsAnchorX
            : lyricsAnchorEdge === 'right'
              ? b.x + b.width
              : b.x
        const rawX = lyricsAnchorEdge === 'right' ? anchor - w : anchor
        const x = Math.min(Math.max(Math.round(rawX), wa.x), wa.x + wa.width - w)
        // 夹取后如果位置变了（窗口比工作区还宽等），把锚点一起挪到实际边缘，
        // 免得下一句短句又弹回原处。
        lyricsAnchorX = lyricsAnchorEdge === 'right' ? x + w : x
        /*
         * 纵向锚定文字顶边，不锚窗口顶边：锁定/解锁只改顶部留白（14 ↔ 40），
         * 锚窗口的话字会整块被推下去再推回来。锚文字后窗口自己上移让位，字在屏幕上不动。
         * 第一包 fit 之前没有 contentTop，用当前 y + 本次偏移作为起点。
         */
        if (typeof lyricsAnchorContentY !== 'number' || !Number.isFinite(lyricsAnchorContentY)) {
          lyricsAnchorContentY = b.y + top
        }
        const y = Math.min(Math.max(Math.round(lyricsAnchorContentY - top), wa.y), wa.y + wa.height - h)
        // 尺寸和位置都没变就不 setBounds：菜单收起、同一句重复 fit 时不要白重绘一帧透明窗。
        if (x === b.x && y === b.y && w === b.width && h === b.height) return
        lyricsWindow.setBounds({ x, y, width: w, height: h })
        // 每次换句都会改尺寸，位置没变就不必再触发一次合并写盘。
        if (x !== b.x || y !== b.y) saveLyricsPos()
      },
    )
  }

  return {
    register,
    create: createLyricsWindow,
    close: closeLyricsWindow,
    stopHoverWatch: stopLyricsHoverWatch,
    isLyricsSender,
    get: () => lyricsWindow,
    getMenu: () => lyricsMenuWindow,
  }
}

module.exports = { createLyricsWindowModule }
