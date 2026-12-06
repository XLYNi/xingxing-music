// 桌面歌词窗 · 窗口贴合：量字、尺寸收放、resize 与主进程事件订阅。
/*
 * 窗口贴着内容：宽度包住当前两句（含译文），高度包住这一组文字。
 * 若按整首歌最长一句定宽，短句时两侧会空出大条透明区域，拖动与穿透的
 * 命中区也比文字大一圈。现在换句即收放，宽度围绕窗口中心变化；
 * 控制条居中定位，所以字变宽变窄时不会横移。
 */
const LYRICS_MIN_W = 340
/* 交错模式两行一左一右，窗口比最长句再宽一点，字才会各自向两侧退开；只加窗口宽度，不收字号，长句仍然是完整一句。 */
const DOUBLE_SPREAD = 48
/*
 * 宽度上限不跟 scale 走，而且必须 ≤ 主进程 LYRICS_MAX_W(1500)：两边上限不一致时，渲染层按 2000 宽度预演字号、主进程却只能给到 1500，
 * 字会按“更宽的窗口”排版然后被窗口裁掉一截。上限也夹到屏幕可用宽度以内。
 */
const LYRICS_MAX_W = 1400
const MENU_MIN_W = 300
let lastFitW = 0
let lastFitH = 0
let dataSeen = false // 第一包歌词到达前不要先缩再涨
let measureCtx = /** @type {CanvasRenderingContext2D | null} */ (null)
// 当前这一组文字：窗口宽度按它们实测，换句即重算
let curText = ''
let nextText = ''
let transText = ''

/* 整体缩放下，留白/行距/控制条跟着一起变，窗口仍按缩放后的文字贴合。这些数字必须和 CSS 里的 calc(... * var(--s)) 对齐，否则字会被窗口裁掉或留空。 */
function padX() {
  return Math.round(18 * scale)
}
function padTop() {
  return Math.round((locked ? 40 : 14) * scale)
}
function padBottom() {
  return Math.round((locked ? 14 : 44) * scale)
}
function barOffset() {
  // 控制条 bottom:8 + 高 32 + 与歌词之间留 7
  return Math.round(47 * scale)
}

/* 用 canvas 量字宽：DOM 量法要先渲染一遍，而窗口宽度又要先定下来，会互相追。字号/字重/字距与 CSS 对齐（当前句 700 字重、.5px 字距、1px 硬描边）。 */
/** @param {string} text @param {number} size @param {number} [weight] @returns {number} */
function measureText(text, size, weight = 700) {
  if (!text) return 0
  if (!measureCtx) {
    const cv = document.createElement('canvas')
    measureCtx = cv.getContext('2d')
  }
  if (!measureCtx) return Array.from(String(text)).length * size * 0.6
  measureCtx.font = `${weight} ${size}px "Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif`
  const chars = Array.from(String(text)).length
  return measureCtx.measureText(String(text)).width + chars * 0.5 * scale + 2 * scale
}

/* 这一组文字里最宽的一条决定窗口宽度。单行排版只有当前句要算。 */
function pairTextWidth() {
  let w = measureText(curText, currentFontSize())
  if (layout !== 'single') {
    w = Math.max(w, measureText(nextText, currentNextSize(), 600))
    w = Math.max(w, measureText(transText, currentTransSize()))
  }
  return w
}

function contentHeight() {
  const el = /** @type {HTMLElement | null} */ (view.querySelector('.pair') || view.querySelector('.empty'))
  // offsetHeight 取布局高度：入场动画的 scale(.992) 不该被算进窗口尺寸。
  const inner = el ? el.offsetHeight : Math.round(52 * scale)
  return Math.ceil(inner + padTop() + padBottom() + 2)
}

function fitWindow() {
  if (!dataSeen && !menuOpen) return
  /*
   * 拖动中一律不重量。窗口此刻会被系统一点点改大（1.5 倍 DPI 上实测 6 段来回 +48px），这里如果按“当前宽度”重排字号，下一句的盒子会越撑越宽；它是右对齐的，文字就一路往左退，
   * 松手再缩回——手感正是“越拖两句离得越远”。
   */
  if (dragging) return
  const textW = pairTextWidth()
  const px = padX()
  const spread = layout === 'double' && nextText ? Math.round(DOUBLE_SPREAD * scale) : 0
  const scr = window.screen || {}
  const capW = Math.max(300, Math.min(LYRICS_MAX_W, (scr.availWidth || 1600) - 40))
  const needW = Math.max(
    Math.min(Math.round(LYRICS_MIN_W * scale), capW),
    Math.min(capW, Math.ceil(textW + px * 2 + 4 + spread)),
  )
  const curW = window.outerWidth || 0
  const curH = window.outerHeight || 0
  // 菜单展开时不改宽：菜单是贴右边缘的实色面板，换句时窗口横向收放会把它拖着走，收起菜单再回到贴合宽度。拖动中同理，尺寸等松手后再对齐。
  const w = menuOpen || dragging ? Math.max(curW, MENU_MIN_W) : Math.max(needW, MENU_MIN_W)
  // 2px 迟滞：文字高度的小数舍入不该每句都触发一次 resize。
  const nextW = Math.abs(w - curW) < 2 ? curW : Math.min(w, capW)
  // 顺序很重要：先按目标宽度定字号，再量高度。
  // 反过来的话，量到的是“刚被旧宽度压小”的那一版字高，窗口会永远慢一拍。
  fitAll(nextW - px * 2)
  const content = contentHeight()
  // 菜单展开时把整块面板放到歌词下面，不压住任何一句：窗口高度 = 歌词 + 间距 + 菜单 + 控制条占位。
  const menuH = menu.offsetHeight || 0
  const rawH = menuOpen ? Math.max(content, content + 10 + menuH + barOffset()) : content
  const h = Math.min(rawH, (scr.availHeight || 1000) - 80)
  const nextH = Math.abs(h - curH) < 2 ? curH : h
  if (nextW === lastFitW && nextH === lastFitH) return
  lastFitW = nextW
  lastFitH = nextH
  if (window.lyricsAPI?.fit) window.lyricsAPI.fit({ width: nextW, height: nextH })
  else {
    try {
      window.resizeTo(nextW, nextH)
    } catch {
      // 无原生 API 的预览环境忽略尺寸调整
    }
  }
}

/* 从菜单/拖动这类“暂时锁尺寸”的状态回到贴合：强制再报一次，别被上一轮的 lastFit 挡掉。 */
function forceFit() {
  lastFitW = 0
  lastFitH = 0
  fitWindow()
}

/* 尺寸由主进程改（fit）时也会触发 resize：之前按目标宽度收字只是预演，窗口真正到位后再量一次，把字号和高度对齐到实际宽度（2px 迟滞不会来回抖）。 */
let rzTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null)
window.addEventListener('resize', () => {
  if (rzTimer) clearTimeout(rzTimer)
  rzTimer = setTimeout(() => fitWindow(), 80)
})

window.lyricsAPI.onData((d) => {
  // 拖动中不重建歌词 DOM：一次换句要新建上百个 span 并重新量字，这一下停顿正好落在拖动中段，看起来就是"拖到一半卡住"。
  if (dragging) {
    pendingData = d
    return
  }
  render(d)
})
// 4 Hz 的轻量进度包；有逐字轴时只当时间校准，没有时才走整行 --p。
window.lyricsAPI.onProgress?.((d) => {
  if (!d || lastIndex !== d.index) return
  if (typeof d.time === 'number') setClock(d.time)
  if (!charEls) setProgress(d.progress)
})
// 主进程轮询鼠标：over 决定控制条浮出，interactive 决定窗口是否接收点击。
window.lyricsAPI.onHover?.((d) => {
  if (!d) return
  document.body.classList.toggle('is-hover', !!d.over)
  document.body.classList.toggle('is-near-unlock', !!d.nearUnlock)
  document.body.classList.toggle('is-interactive', !!d.interactive)
  // 指针移出窗内时菜单跟着收起，避免一块不可点的面板挂在桌面上。
  if (!d.over && menuOpen) setMenu(false)
  // 自愈：窗口尺寸不总是靠 fit 事件维持——DPI 切换、系统改窗口或其他残留
  // 都可能留下一块比文字大一圈的透明框。鼠标一进来就按当前文字重新贴合一次，
  // 差 8px 以上才动，正常贴合态不会触发。
  if (d.over && !menuOpen && !dragging) {
    const wantH = contentHeight()
    if (Math.abs((window.outerHeight || 0) - wantH) > 8) forceFit()
  }
})
