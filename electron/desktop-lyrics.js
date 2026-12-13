// 桌面歌词窗 · 状态与排版基础：DOM 引用、偏好、配色/布局、字号与逐字上色。
// 该目录下 desktop-lyrics-*.js 按 HTML 中的 script 顺序共享同一个全局词法环境。
// 桌面歌词窗的渲染脚本（从 desktop-lyrics.html 内联块抽出）
// 抽出的目的：CSP 不再需要 script-src 'unsafe-inline'。
/** @param {string} id @returns {HTMLElement} */
const byId = (id) => /** @type {HTMLElement} */ (document.getElementById(id))

const root = document.documentElement
const view = byId('view')
const playBtn = byId('playToggle')
const lockBtn = byId('lock')
const unlockBtn = byId('unlock')
const controls = byId('controls')
const settingsBtn = byId('settingsBtn')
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
// 锁定状态不跨会话记忆：每次歌词窗加载后的第一次偏好应用只用来「引导」——强制解锁，
// 之后（设置页/浮层里的切换）才按设置里的值走。
let lockedBootstrapped = false
let layout = 'double'
let palette = 'dusk'
let pin = true
let opacity = 1
let charPct = /** @type {number[] | null} */ (null) // 上一帧每个字的描红百分比，用来跳掉没变化的 style 写入
// 拖动中：只挂起尺寸重算和整包补渲染；逐字上色降到约 30fps、换句照常继续。
// 完全停钟会让拖着的歌词停在原地，和正在播放的音频脱节；全速写样式又和主进程 8ms 一拍的窗口移动抢渲染管线。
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
}

function applyLayout() {
  view.dataset.layout = layout
  /*
   * 换排版模式时不能只换 CSS：当前句落上槽还是下槽由行号奇偶决定，
   * 单行态一直把 is-flip 关着，直接切回双行/居中会沿用旧槽位，直到下一句才纠正。
   * 这里按最近一包歌词重新决定槽位，切换当下就正确。
   */
  if (lyricPair) {
    const d = lastLyricData
    const i = lastIndex
    const hasNext =
      !!d &&
      Array.isArray(d.lines) &&
      i >= 0 &&
      i + 1 < d.lines.length &&
      !!String(d.lines[i + 1] && d.lines[i + 1].text ? d.lines[i + 1].text : '').trim()
    const flip = (layout === 'double' || layout === 'center') && hasNext && i >= 0 && i % 2 === 1
    lyricFlipped = flip
    lyricPair.classList.toggle('is-flip', flip)
  }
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
  // 锁定状态不跨会话记忆：第一次应用偏好时强制解锁，并把设置里的存量 locked 归零，
  // 否则设置页开关会显示成「开」而歌词其实是解锁的。引导之后用户主动切换锁定照常生效。
  let nextLocked = false
  if (lockedBootstrapped) {
    nextLocked = typeof p.locked === 'boolean' ? p.locked : locked
  } else {
    lockedBootstrapped = true
    if (p.locked === true) savePrefs({ locked: false })
  }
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
  // 先按新 scale/字号档重算整首歌的基准字号，再应用字号并贴合；否则放大只长窗口、字要等下一包歌词。
  refreshSongSize()
  applyFont()
  fitWindow()
  // 锁定态的解锁胶囊命中带按 scale 放大/缩小；主进程轮询点击穿透时需要最新的 scale。
  syncInteractionState()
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
 * 行内文字是逐字 inline-block，实际宽度常比 canvas 量宽多出 0.1~0.5px；
 * 行宽如果刚好等于可用宽，浏览器就会认为最后半个字越界，给整行加上省略号。
 * 这里给文字盒留 2px 亚像素余量，余量落在窗口左右各 18px 的 padding 内，不会把窗口撑宽。
 */
const FIT_LINE_SAFETY = 2
/** @param {HTMLElement | null} el @param {number} max @param {number} min @param {number} avail */
function fitLine(el, max, min, avail) {
  if (!el) return
  // 显式给宽度：父容器此刻可能还是旧宽度，按 max-width 收字会被父容器二次夹住。
  if (avail > 0) el.style.width = Math.ceil(avail) + FIT_LINE_SAFETY + 'px'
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
  /*
   * 字号基准由“整首歌最长的一句”决定（ensureSongSize 切歌时算一次），当前句/下一句/译文按同一比例缩。
   * 之前每句都用自己的长度收字：长句 20px、下一句短就跳回 36px，换句像在放大缩小地跳。
   */
  const base = currentFontSize()
  const curMax = songCurSize > 0 ? Math.min(songCurSize, base) : base
  const ratio = base > 0 ? curMax / base : 1
  /*
   * 交错布局下槽整行缩进 STAGGER_CHARS 个字（CSS margin-left: var(--stagger)）：缩进那行只能用到“整宽减缩进”，
   * 上槽照常吃满整宽。当前句按行号奇偶落在上/下槽（lyricFlipped），所以两行的可用宽也跟着换。
   */
  const stagger = layout === 'double' && next ? staggerPx() : 0
  const bottomLane = stagger > 0 ? Math.max(60, avail - stagger) : avail
  const curLane = lyricFlipped ? bottomLane : avail
  const nextLane = lyricFlipped ? avail : bottomLane
  fitLine(cur, curMax, Math.max(10, Math.round(16 * scale)), curLane)
  /*
   * 下一句和当前句同字号：双行只在颜色/透明度上分主次。以前下一句小 1/6，
   * 轮到它变成当前句时会整行放大 20%，一次换句就是一次“跳着放大”。
   */
  fitLine(next, curMax, Math.max(9, Math.round(14 * scale)), nextLane)
  /*
   * 强制两句同字号：fitLine 各自按自己的可用宽度降档（下槽少 4 字），
   * 只要下槽那句差两三像素放不下，就会出现一行 42、一行 40。
   * 取两者较小值统一应用，宁可变小一点，也不让两行一大一小。
   */
  if (cur && next) {
    const curSize = parseFloat(cur.style.fontSize) || 0
    const nextSize = parseFloat(next.style.fontSize) || 0
    if (curSize > 0 && nextSize > 0 && curSize !== nextSize) {
      const common = Math.min(curSize, nextSize)
      cur.style.fontSize = common + 'px'
      next.style.fontSize = common + 'px'
    }
  }
  fitLine(
    trans,
    Math.max(9, Math.round(currentTransSize() * ratio)),
    Math.max(8, Math.round(10 * scale)),
    avail,
  )
}

function applyFont() {
  root.style.setProperty('--cur-size', currentFontSize() + 'px')
  root.style.setProperty('--next-size', currentNextSize() + 'px')
  root.style.setProperty('--trans-size', currentTransSize() + 'px')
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

/* 拖动时限制逐字上色频率：约 30fps 足够看出连续描金，又不会和 8ms 一次的窗口移动抢帧。 */
const DRAG_PAINT_INTERVAL = 32
let lastDragPaintAt = 0

function tickChars() {
  paintRaf = 0
  if (!charEls || !charTimes || clockBase < 0) return
  const perf = performance.now()
  const now = clockPlaying ? clockBase + (perf - clockAt) / 1000 : clockBase
  lastTime = now
  if (dragging && perf - lastDragPaintAt < DRAG_PAINT_INTERVAL) {
    if (clockPlaying && charEls) paintRaf = requestAnimationFrame(tickChars)
    return
  }
  lastDragPaintAt = perf
  // 行号在浮窗本地按同一个钟补进（主窗 4 Hz 推送会晚 80~250ms）；补进后 render 会重开 rAF。
  if (advanceIndexByClock(now)) return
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
  // 4Hz 的进度包在校准绝对时间后立即补一帧；拖动中同样接受，逐字钟继续走，只是上色频率由 tickChars 限制。
  paintChars(v)
  stopCharClock()
  if (clockPlaying && charEls && !document.hidden) paintRaf = requestAnimationFrame(tickChars)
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
