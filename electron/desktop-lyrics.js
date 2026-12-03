// 桌面歌词窗的渲染脚本（从 desktop-lyrics.html 内联块抽出）
// 抽出的目的：CSP 不再需要 script-src 'unsafe-inline'。
/** @param {string} id @returns {HTMLElement} */
const byId = (id) => /** @type {HTMLElement} */ (document.getElementById(id))

const root = document.documentElement
const view = byId('view')
const playBtn = byId('playToggle')
const lockBtn = byId('lock')
const unlockBtn = byId('unlock')
const lockRow = byId('lockRow')
const pinRow = byId('pinRow')
const controls = byId('controls')
const settingsBtn = byId('settingsBtn')
const menu = byId('menu')
const fontDownMenu = /** @type {HTMLButtonElement} */ (byId('fontDownMenu'))
const fontUpMenu = /** @type {HTMLButtonElement} */ (byId('fontUpMenu'))
const fontValue = byId('fontValue')
const scaleValue = byId('scaleValue')
const layoutSeg = byId('layoutSeg')
const paletteSwatches = byId('paletteSwatches')
const closeBtn = byId('close')
const closeBottom = byId('closeBottom')
// HTML 文本/属性统一转义，含单引号，避免未来改用单引号属性时被注入。
const ESC_MAP = /** @type {Record<string, string>} */ ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
})
/** @param {unknown} s @returns {string} */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC_MAP[c])
/** @type {(s: unknown) => string} */
const escAttr = esc

const PLAY_ICON = '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.5 13 8 4 13.5z"/></svg>'
const PAUSE_ICON =
  '<svg viewBox="0 0 16 16" fill="currentColor"><rect x="3.6" y="2.8" width="3.1" height="10.4" rx=".8"/><rect x="9.3" y="2.8" width="3.1" height="10.4" rx=".8"/></svg>'
const STYLE_KEY = 'xingxing-desktop-lyrics-style'

/* 三套配色只改文字层，不碰整窗材质。暮光对应 QQ 的冷蓝下一句与金黄当前句；
   晚樱对应网易云的整句粉；月白使用白字与暖金进度。文字统一加一层深色硬描边。 */
/** @typedef {{ next: string, base: string, fill: string, trans: string, stroke: string, nextShadow: string, curShadow: string, transShadow: string }} LyricPalette */
/** @type {Record<string, LyricPalette>} */
const PALETTES = {
  dusk: {
    next: '#9bd8ff',
    base: '#79c8ff',
    fill: '#ffdf58',
    trans: 'rgba(205, 234, 255, .64)',
    stroke: 'rgba(6, 24, 60, .9)',
    nextShadow: '0 1px 2px rgba(4, 10, 26, .72), 0 0 7px rgba(62, 136, 226, .18)',
    curShadow: '0 1px 2px rgba(3, 9, 24, .82), 0 0 11px rgba(58, 140, 255, .26)',
    transShadow: '0 1px 3px rgba(0, 0, 0, .6)',
  },
  sakura: {
    next: '#ffd0de',
    base: '#ffc4d4',
    fill: '#ff9fba',
    trans: 'rgba(255, 210, 224, .64)',
    stroke: 'rgba(54, 10, 28, .82)',
    nextShadow: '0 1px 2px rgba(48, 8, 24, .62), 0 0 9px rgba(255, 128, 168, .22)',
    curShadow: '0 1px 2px rgba(44, 6, 22, .72), 0 0 12px rgba(255, 126, 168, .26)',
    transShadow: '0 1px 3px rgba(48, 8, 24, .58)',
  },
  moon: {
    next: 'rgba(255, 255, 255, .62)',
    base: '#fff',
    fill: '#ffd36e',
    trans: 'rgba(255, 255, 255, .58)',
    stroke: 'rgba(24, 18, 10, .72)',
    nextShadow: '0 1px 2px rgba(0, 0, 0, .7), 0 0 7px rgba(255, 255, 255, .12)',
    curShadow: '0 1px 2px rgba(0, 0, 0, .76), 0 0 12px rgba(255, 211, 110, .2)',
    transShadow: '0 1px 3px rgba(0, 0, 0, .6)',
  },
}

const LAYOUTS = ['double', 'center', 'single']
let lastIndex = -2
let lastProgress = 0
let lastTime = -1
// 当前句的逐字时间轴。有真实逐字轴就按字上色；没有时按整行时长均分近似。
let charEls = /** @type {HTMLElement[] | null} */ (null)
let charTimes = /** @type {LyricsChar[] | null} */ (null)
let clockBase = -1
let clockAt = 0
let clockPlaying = false
let clockOffset = 0
let paintRaf = 0
let menuOpen = false
// 字号、锁定、排版、配色、置顶、文字不透明度统一存在主进程设置里（主窗设置页也读写这一份）。
// 这里的内存副本只用于渲染，改动一律走 savePrefs 回传。
let fontLevel = 0
// 整体缩放：字号、行距、留白、控制条一起等比变。与字号档位相乘，字号档调“字多大”，缩放调“整块多大”（含控制条与四周留白）。
let scale = 1
let locked = false
let layout = 'double'
let palette = 'dusk'
let pin = true
let opacity = 1
let charPct = /** @type {number[] | null} */ (null) // 上一帧每个字的描红百分比，用来跳掉没变化的 style 写入
// 拖动中：逐字上色、换句重建、尺寸重算一律挂起，只让窗口跟手。
// 这几件都是主线程上的 DOM 写入，和主进程 8ms 一拍的移动抢同一个渲染管线，表现出来就是"拖一下卡一下"。
let dragging = false
let pendingData = /** @type {DesktopLyricsData | null} */ (null)

/* 首帧先用默认值渲染，拿到主进程偏好后覆盖。
   历史版本只把设置存在本地，首次升级时迁移到主进程并删除旧记录。 */
/** @returns {DesktopLyricsPrefs | null} */
function legacyStylePatch() {
  try {
    const style = JSON.parse(localStorage.getItem(STYLE_KEY) || '{}')
    if (!style || typeof style !== 'object') return null
    /** @type {DesktopLyricsPrefs} */
    const patch = {}
    if (Number.isInteger(style.fontLevel)) patch.fontLevel = style.fontLevel
    if (typeof style.locked === 'boolean') patch.locked = style.locked
    if (typeof style.layout === 'string' && LAYOUTS.includes(style.layout)) patch.layout = style.layout
    if (typeof style.palette === 'string' && PALETTES[style.palette]) patch.palette = style.palette
    if (typeof style.pin === 'boolean') patch.pin = style.pin
    return Object.keys(patch).length ? patch : null
  } catch {
    return null
  }
}

async function loadPrefs() {
  /** @type {DesktopLyricsPrefs | null} */
  let prefs = null
  try {
    const r = await window.lyricsAPI?.getSettings?.()
    if (r && r.ok !== false && r.lyrics) prefs = r.lyrics
  } catch {
    // 预览环境没有原生桥：直接用默认值
  }
  if (prefs && !prefs.configured) {
    const legacy = legacyStylePatch()
    if (legacy) {
      try {
        const r = await window.lyricsAPI.setSettings(legacy)
        if (r && r.ok !== false && r.lyrics) prefs = r.lyrics
        localStorage.removeItem(STYLE_KEY)
      } catch {
        // 迁移失败就保持歌词窗自己的默认值，不阻断打开
      }
    }
  }
  applyPrefs(prefs || {})
}

/** @param {DesktopLyricsPrefs} patch */
function savePrefs(patch) {
  try {
    const p = window.lyricsAPI?.setSettings?.(patch)
    if (p && typeof p.catch === 'function') p.catch(() => {})
  } catch {
    // 预览环境没有原生桥时只保留内存状态
  }
}

function applyPalette() {
  const p = PALETTES[palette] || PALETTES.dusk
  root.style.setProperty('--next-fg', p.next)
  root.style.setProperty('--cur-base', p.base)
  root.style.setProperty('--cur-fill', p.fill)
  root.style.setProperty('--trans-fg', p.trans)
  root.style.setProperty('--lyric-stroke', p.stroke)
  root.style.setProperty('--next-shadow', p.nextShadow)
  root.style.setProperty('--cur-shadow', p.curShadow)
  root.style.setProperty('--trans-shadow', p.transShadow)
  const swatches = /** @type {HTMLElement[]} */ (
    Array.from(paletteSwatches.querySelectorAll('[data-palette]'))
  )
  swatches.forEach((el) => {
    el.setAttribute('aria-pressed', el.dataset.palette === palette ? 'true' : 'false')
  })
}

function applyLayout() {
  view.dataset.layout = layout
  const segButtons = /** @type {HTMLElement[]} */ (Array.from(layoutSeg.querySelectorAll('[data-layout]')))
  segButtons.forEach((el) => {
    el.setAttribute('aria-pressed', el.dataset.layout === layout ? 'true' : 'false')
  })
  fitAll()
}

/* 文字不透明度只落在歌词层：控制条、菜单、解锁胶囊是功能层，始终实心。 */
function applyOpacity() {
  root.style.setProperty('--lyric-alpha', String(opacity))
}

/* 主进程广播的偏好是唯一真相源：浮窗自己改的、设置页改的都回到这里应用。每一项都幂等，重复应用不会造成可见跳动（fit 有迟滞）。 */
/** @param {DesktopLyricsPrefs} p */
function applyPrefs(p) {
  if (!p || typeof p !== 'object') return
  fontLevel = Number.isInteger(p.fontLevel) ? Math.max(-2, Math.min(4, Number(p.fontLevel))) : fontLevel
  scale = Number.isFinite(p.scale) ? Math.min(2, Math.max(0.7, Number(p.scale))) : scale
  layout = typeof p.layout === 'string' && LAYOUTS.includes(p.layout) ? p.layout : layout
  palette = typeof p.palette === 'string' && PALETTES[p.palette] ? p.palette : palette
  opacity = Number.isFinite(p.opacity) ? Math.min(1, Math.max(0.35, Number(p.opacity))) : opacity
  const nextLocked = typeof p.locked === 'boolean' ? p.locked : locked
  const nextPin = typeof p.pin === 'boolean' ? p.pin : pin
  applyPalette()
  applyLayout()
  applyScale()
  applyOpacity()
  setLocked(nextLocked, false)
  setPin(nextPin, false)
}

/* 缩放系数落在 --s 上：CSS 的留白、行距、控制条尺寸全部 calc(... * var(--s))，字号由 applyFont 按 scale 直接算，两边一起变才是“整体缩放”。 */
function applyScale() {
  root.style.setProperty('--s', String(scale))
  applyFont()
  // 面板里的缩放行跟滚轮共用同一个 scale，显示要一起刷新。
  if (scaleValue) scaleValue.textContent = Math.round(scale * 100) + '%'
  fitWindow()
}

function currentFontSize() {
  return Math.round((36 + fontLevel * 2) * scale)
}

function currentNextSize() {
  // 下一句只比当前句低约 1/6；QQ 的双行是两条完整歌词，不是“当前句 + 小字注脚”。
  return Math.round((30 + Math.round(fontLevel * 1.5)) * scale)
}

function currentTransSize() {
  return Math.max(11, Math.round((14 + fontLevel) * scale))
}

/*
 * 长句不靠省略号截断：当前句从 36px 逐档降到 16px，下一句和译文也跟着降一点。桌面歌词被截掉半句比字号小一点难看得多。avail 是“目标窗口宽度下的正文宽度”，不是当前 DOM 宽度：窗口
 * resize 要走 IPC，用旧宽度收字会先缩一次、等 resize 回来再弹回原字号，每换一句闪一下。
 */
/** @param {HTMLElement | null} el @param {number} max @param {number} min @param {number} avail */
function fitLine(el, max, min, avail) {
  if (!el) return
  // 显式给宽度：父容器此刻可能还是旧宽度，按 max-width 收字会被父容器二次夹住。
  if (avail > 0) el.style.width = avail + 'px'
  el.style.fontSize = ''
  let size = max
  el.style.fontSize = size + 'px'
  while (size > min && el.scrollWidth > el.clientWidth) {
    size -= 1
    el.style.fontSize = size + 'px'
  }
}

/** @param {number} [availPx] */
function fitAll(availPx) {
  const avail = Math.round(
    typeof availPx === 'number' && availPx > 0 ? availPx : view.clientWidth - padX() * 2,
  )
  const cur = /** @type {HTMLElement | null} */ (view.querySelector('.cur'))
  const next = /** @type {HTMLElement | null} */ (view.querySelector('.next'))
  const trans = /** @type {HTMLElement | null} */ (view.querySelector('.trans'))
  fitLine(cur, currentFontSize(), Math.max(10, Math.round(16 * scale)), avail)
  fitLine(next, currentNextSize(), Math.max(9, Math.round(14 * scale)), avail)
  fitLine(trans, currentTransSize(), Math.max(8, Math.round(10 * scale)), avail)
}

function applyFont() {
  root.style.setProperty('--cur-size', currentFontSize() + 'px')
  root.style.setProperty('--next-size', currentNextSize() + 'px')
  root.style.setProperty('--trans-size', currentTransSize() + 'px')
  fontValue.textContent = String(currentFontSize())
  fontDownMenu.disabled = fontLevel <= -2
  fontUpMenu.disabled = fontLevel >= 4
  fitAll()
  fitWindow()
}

// 没有逐字轴的老歌/其他平台：按当前句到下一句的时间均分到每个字。
// 这是近似节奏，至少不会整行一次性扫完；有逐字轴时永远优先用真实字时间。
/** @param {unknown} text @param {number} start @param {number} end @returns {LyricsChar[]} */
function estimateChars(text, start, end) {
  const chars = Array.from(String(text || ''))
  if (!chars.length) return []
  const span = Number(end) - Number(start)
  const step = Number.isFinite(span) && span > 0 ? Math.max(0.08, span / chars.length) : 0.5
  return chars.map((ch, i) => ({
    text: ch,
    start: Number(start) + i * step,
    dur: step,
  }))
}

/** @param {unknown} v */
function setProgress(v) {
  lastProgress = Math.max(0, Math.min(1, Number(v) || 0))
  const el = /** @type {HTMLElement | null} */ (view.querySelector('.cur'))
  if (el) el.style.setProperty('--p', (lastProgress * 100).toFixed(2) + '%')
}

/* 逐字描红：以主窗发来的绝对歌词时间为准，rAF 在 4 Hz 包之间做外推。每个字按自己的起唱时间开始、在自己的时值内从左到右描满，长音不会一跳到整字全金。 */
/** @param {number} t @returns {boolean} */
function paintChars(t) {
  if (!charEls || !charTimes) return false
  const now = Number(t)
  if (!Number.isFinite(now)) return false
  for (let n = 0; n < charEls.length; n++) {
    const timing = charTimes[n] || {}
    const start = Number(timing.start)
    const dur = Number(timing.dur)
    let p = 1
    if (!Number.isFinite(start) || now < start) p = 0
    else if (Number.isFinite(dur) && dur > 0.001) p = Math.min(1, (now - start) / dur)
    else p = 1
    const el = charEls[n]
    /*
     * 已经唱完的 100% 和还没起唱的 0% 都是常量：只写一次，之后每帧跳过。逐字动画真正需要重绘的永远只有正在唱的那一两个字，旧写法每帧给整行每个字都写一次 style，60fps 下是拖动掉帧的另一半原因。
     */
    const pct = p >= 1 ? 100 : p <= 0 ? 0 : Math.round(p * 200) / 2
    if (!charPct || charPct[n] !== pct) {
      if (charPct) charPct[n] = pct
      el.style.setProperty('--chp', pct + '%')
    }
    const on = p >= 1
    if (el.dataset.sung !== (on ? '1' : '0')) {
      el.classList.toggle('is-sung', on)
      el.dataset.sung = on ? '1' : '0'
    }
  }
  return true
}

function stopCharClock() {
  if (paintRaf) cancelAnimationFrame(paintRaf)
  paintRaf = 0
}

function tickChars() {
  paintRaf = 0
  if (dragging) return
  if (!charEls || !charTimes || clockBase < 0) return
  const now = clockPlaying ? clockBase + (performance.now() - clockAt) / 1000 : clockBase
  lastTime = now
  paintChars(now)
  if (clockPlaying && charEls) paintRaf = requestAnimationFrame(tickChars)
}

/** @param {unknown} t */
function setClock(t) {
  const raw = Number(t)
  if (!Number.isFinite(raw)) return
  const v = raw - clockOffset
  clockBase = v
  clockAt = performance.now()
  lastTime = v
  // 4Hz 的进度包会顺手把逐字 rAF 拉起来，拖动中必须拒绝，否则松手前每 250ms 就会把上色循环重新点燃一次。
  if (dragging) return
  paintChars(v)
  stopCharClock()
  if (clockPlaying && charEls) paintRaf = requestAnimationFrame(tickChars)
}

function clearCharState() {
  stopCharClock()
  charEls = null
  charTimes = null
  charPct = null
  clockBase = -1
  lastTime = -1
}

/** @param {boolean} playing */
function setPlayIcon(playing) {
  playBtn.innerHTML = playing ? PAUSE_ICON : PLAY_ICON
  playBtn.setAttribute('aria-label', playing ? '暂停' : '播放')
}

/** @param {DesktopLyricsData | null | undefined} d */
function render(d) {
  if (!d) return
  // 老数据里可能没有 theme 字段（比如主进程补推的是本次改动之前的缓存），这时候保持当前配色，别把已同步好的主题硬刷回深色。
  if (d.theme) root.dataset.theme = d.theme === 'light' ? 'light' : 'dark'
  // 主窗把歌词偏移叠在 time 里；chars 的时间轴是原始音频时间，换算时先剔掉偏移。
  clockOffset = Number(d.offset) || 0
  view.dataset.layout = layout
  const lines = d.lines || []
  // 窗口尺寸跟着这一包内容走：宽按当前这两句实测，高按这组文字实测。
  dataSeen = true
  if (!lines.length) {
    lastIndex = -2
    curText = ''
    nextText = ''
    transText = ''
    clearCharState()
    view.innerHTML =
      '<div class="empty"><h3>' + esc(d.title || '桌面歌词') + '</h3><p>暂无歌词 · 拖动顶部移动窗口</p></div>'
    fitWindow()
    return
  }
  // d.index=-1 表示前奏/间奏（主窗不高亮任何行），不能再被抬成 0 误高亮第一行
  // 缺失/NaN index 不能按位或成 0，否则会误高亮第一行。
  const i = Number.isFinite(Number(d.index)) ? Number(d.index) : -1
  if (i < 0 || i >= lines.length) {
    lastIndex = i
    curText = ''
    nextText = ''
    transText = ''
    clearCharState()
    view.innerHTML =
      '<div class="empty"><h3>' +
      esc(d.title || '桌面歌词') +
      '</h3><p>' +
      esc(d.playing ? '♪ 前奏 / 间奏…' : '已暂停') +
      '</p></div>'
    fitWindow()
    return
  }
  const cur = /** @type {LyricsLine} */ (lines[i] || {})
  const next = i + 1 < lines.length ? lines[i + 1] : null
  const hasNext = !!(next && next.text)
  const hasTrans = !!(cur.trans && String(cur.trans).trim())
  // 这一组的文字先记下来：fitWindow 量宽用它，不依赖 DOM 文本（逐字 span 拼出来的一样长）
  curText = String(cur.text || '')
  nextText = hasNext ? String(next.text || '') : ''
  transText = hasTrans ? String(cur.trans || '') : ''
  const exactChars = Array.isArray(cur.chars) && cur.chars.length > 0
  // 有逐字轴时用真实字时间；没有时按本句到下一句的时间均分近似，仍然逐字上色，不再让整行从左到右一口气扫完。
  const lineStart = Number(cur.time)
  const lineEnd = Number(cur.end ?? next?.time)
  /** @type {LyricsChar[]} */
  const chars = exactChars
    ? /** @type {LyricsChar[]} */ (cur.chars)
    : estimateChars(
        cur.text,
        Number.isFinite(lineStart) ? lineStart : 0,
        Number.isFinite(lineEnd) && lineEnd > lineStart
          ? lineEnd
          : (Number.isFinite(lineStart) ? lineStart : 0) + Array.from(String(cur.text || '')).length * 0.5,
      )
  const hasChars = chars.length > 0
  // 没有下一句时，当前句不硬挂在左上；居中/单行/双行三种布局都要能吃这张状态。
  const solo = !hasNext
  // QQ 双行是“两个槽位 + 当前句交替”：上左/下右固定，每换一句，当前句在上下槽位之间交替，下一句占另一个槽位。
  // 这样旧下一句原地变成当前句，只替换另一槽位，形成循环，而不是两行一起跳。
  // 用行号的奇偶决定当前句落在上槽还是下槽。样式只在“交错”布局生效，居中/单行布局切回来时仍然保留正确槽位，不需要重新按行号算一次。
  const flip = !solo && i % 2 === 1
  const nextHtml = hasNext ? '<div class="line next">' + esc(next.text) + '</div>' : ''
  const transHtml = hasTrans ? '<div class="line trans">' + esc(cur.trans) + '</div>' : ''
  const curInner = hasChars
    ? chars
        .map((c) => '<span class="ch" data-ch="' + escAttr(c.text) + '">' + esc(c.text) + '</span>')
        .join('')
    : esc(cur.text)
  const curHtml =
    '<div class="line cur' +
    (d.playing ? '' : ' is-paused') +
    (hasChars ? ' has-chars' : '') +
    '" data-text="' +
    escAttr(cur.text) +
    '">' +
    curInner +
    '</div>'
  const resetProgress = i !== lastIndex
  if (resetProgress) lastTime = -1
  lastIndex = i
  clockPlaying = !!d.playing
  view.innerHTML =
    '<div class="pair' +
    (solo ? ' is-solo' : '') +
    (flip ? ' is-flip' : '') +
    '">' +
    curHtml +
    nextHtml +
    transHtml +
    '</div>'
  setPlayIcon(!!d.playing)
  charEls = hasChars ? /** @type {HTMLElement[]} */ (Array.from(view.querySelectorAll('.cur .ch'))) : null
  charTimes = hasChars ? chars : null
  charPct = hasChars ? new Array(chars.length).fill(-1) : null
  stopCharClock()
  if (hasChars) {
    const seed = typeof d.time === 'number' ? d.time : lastTime
    if (Number.isFinite(seed) && seed >= 0) setClock(seed)
  } else if (resetProgress) {
    setProgress(0)
  } else {
    setProgress(lastProgress)
  }
  applyFont()
  applyLayout()
  fitWindow()
}

function syncInteractionState() {
  try {
    window.lyricsAPI?.setInteractionState?.({ locked, menuOpen })
  } catch {
    // 预览环境没有原生桥时忽略
  }
}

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
  unlockBtn.inert = locked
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
     * 控制条和右上角关闭钮都是绝对定位、吃窗口尺寸：条是 left:50% + bottom，窗口一变宽变高就横竖都偏；× 贴右边，直接跟着右边缘走。把两者的实际位置换算成 left/top 钉住，对面那一边置
     * auto。
     */
    const cr = controls.getBoundingClientRect()
    controls.style.left = Math.round(cr.left + cr.width / 2) + 'px'
    controls.style.top = Math.round(cr.top) + 'px'
    controls.style.bottom = 'auto'
    const xr = closeBtn.getBoundingClientRect()
    if (xr.width > 0) {
      closeBtn.style.left = Math.round(xr.left) + 'px'
      closeBtn.style.top = Math.round(xr.top) + 'px'
      closeBtn.style.right = 'auto'
    }
  } else {
    if (pairEl) pairEl.style.width = ''
    view.style.alignItems = ''
    controls.style.left = ''
    controls.style.top = ''
    controls.style.bottom = ''
    closeBtn.style.left = ''
    closeBtn.style.top = ''
    closeBtn.style.right = ''
  }
  if (dragging) {
    stopCharClock()
  } else if (clockPlaying && charEls && !paintRaf && !document.hidden) {
    paintRaf = requestAnimationFrame(tickChars)
  }
}
function endWindowDrag() {
  if (dragPointerId === null) return
  const id = dragPointerId
  dragPointerId = null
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
  setDragging(true)
  try {
    document.body.setPointerCapture(e.pointerId)
  } catch {
    // 捕获失败仍可拖动，主进程按光标位移移动窗口
  }
  try {
    window.lyricsAPI.dragStart?.()
  } catch {
    // 预览环境没有原生桥时忽略
  }
}
document.body.addEventListener('pointerdown', startWindowDrag)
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
setLocked(locked, false)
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
