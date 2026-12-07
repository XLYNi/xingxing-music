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
const MIN_CONTENT_W = 300
let lastFitW = 0
let lastFitH = 0
let lastContentTop = 0
let lastHealAt = 0
/*
 * 整首歌统一字号：以前每次换句都按当前这句重新收字，长句 20px、下一句短就跳回 36px，
 * 一句一个字号，看起来就是“换句时跳着放大”。现在切歌时先按整首最长的一句算出
 * 全曲能用的最大字号，之后所有句子都用它，换句只改窗口宽度、不再改字号。
 */
let songKey = ''
let songCurSize = 0
/* 整首最宽一句的像素宽（按统一字号量）：窗口宽度按它定死，长短句交替时窗不再一伸一缩。 */
let songWidth = 0
/*
 * 整首歌里出现过的最大双行高度。同一首歌内只增不减：有译文的句子比没译文的高，
 * 末句没有下一句又只剩一行；如果每句都按当次实测高度去 fit，窗口会在换句时
 * 一次次 setBounds 重新合成——透明窗上就是肉眼可见的“闪一下/抬一下”。
 * 多出来的部分是透明留白，不影响可读性，换来的是一首歌内窗口完全静止。
 */
let songMaxPairH = 0

/** @param {string} text @param {number} max @param {number} min @param {number} avail */
function fitSizeFor(text, max, min, avail) {
  let size = max
  while (size > min && measureText(text, size) > avail) size -= 1
  return size
}

/**
 * 按整首歌词重算统一字号；同一首歌只算一次（scale 改变时清 key 重算）。
 * @param {Array<{ text?: string, trans?: string }> | undefined} lines
 * @param {string | undefined} key
 */
function ensureSongSize(lines, key) {
  // 空歌词包（刚切歌、加载中）不占 key、也不沿用上一首的宽度和字号：
  // 否则真正的歌词到达时会被当成同一首歌直接跳过，整首停在“没有基准”的状态。
  if (!lines || !lines.length) {
    songKey = ''
    songCurSize = 0
    songWidth = 0
    songMaxPairH = 0
    return
  }
  // scale 直接决定字号基准，滚轮改缩放时要重算，一并编进 key。
  const k = String(key || '') + '@' + scale
  if (k === songKey && songCurSize > 0) return
  songKey = k
  // 换歌/改缩放后重新累计最高双行，上一首的留白不沿用。
  songMaxPairH = 0
  const scr = window.screen || {}
  const capW = Math.max(300, Math.min(LYRICS_MAX_W, (scr.availWidth || 1600) - 40))
  const avail = Math.max(80, capW - padX() * 2)
  const max = currentFontSize()
  const min = Math.max(10, Math.round(16 * scale))
  let size = max
  for (const line of lines || []) {
    const text = String(line && line.text ? line.text : '')
    if (!text) continue
    const s = fitSizeFor(text, max, min, avail)
    if (s < size) size = s
  }
  songCurSize = size
  // 统一字号下再量一遍整首最宽的一句：窗口宽度按这个定死，换句只换字不换窗。
  const ratio = max > 0 ? size / max : 1
  let width = 0
  for (const line of lines || []) {
    const text = String(line && line.text ? line.text : '')
    if (text) width = Math.max(width, measureText(text, size))
    const trans = String(line && line.trans ? line.trans : '')
    if (trans) {
      width = Math.max(width, measureText(trans, Math.round(currentTransSize() * ratio)))
    }
  }
  songWidth = Math.min(width, avail)
}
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
  /* 两种状态固定 14：解锁胶囊放在底部留白里，顶部不再需要为它让位。
     锁/解锁的 padding 一致，窗口高度、坐标、字号都不变，切换时画面完全静止。 */
  return Math.round(14 * scale)
}
function padBottom() {
  /*
   * 锁定态不再把底部留白从 44 缩到 14。控制条贴窗口底边，一锁高度就少 30px，
   * 底边跟着往上收，那条控制条就像被“直接甩上去”一样跳一下（解锁再甩回来）。
   * 两种状态都留 44：锁定后这段是透明空白（锁定时本就不接管鼠标），看得见的只有字。
   */
  return Math.round(44 * scale)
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
  // 空态（加载中/暂无歌词/前奏间奏）没有歌词文本：按 .empty 里的歌名和提示量宽。
  // 它们的字号已经跟歌词同档，不量就会停在最小宽度，字被窗口裁成两三行。
  if (!curText && !nextText && !transText) {
    const h = /** @type {HTMLElement | null} */ (view.querySelector('.empty h3'))
    const p = /** @type {HTMLElement | null} */ (view.querySelector('.empty p'))
    const title = h && h.textContent ? h.textContent : ''
    const tip = p && p.textContent ? p.textContent : ''
    w = Math.max(w, measureText(title, currentFontSize(), 600), measureText(tip, currentFontSize(), 400))
  }
  return w
}

function pairHeight() {
  const el = /** @type {HTMLElement | null} */ (view.querySelector('.pair') || view.querySelector('.empty'))
  // offsetHeight 取布局高度：入场动画的 translateY 不该被算进窗口尺寸。
  return el ? el.offsetHeight : Math.round(52 * scale)
}

function contentHeight() {
  return Math.ceil(pairHeight() + padTop() + padBottom() + 2)
}

/**
 * 歌词块相对窗口顶部的偏移。锁定态顶部留 40 给解锁胶囊、非锁定只留 14，
 * 主进程用这个值反推窗口 y，锁定时窗口向上让位，文字在屏幕上不动。
 */
function contentTop() {
  const el = /** @type {HTMLElement | null} */ (view.querySelector('.pair') || view.querySelector('.empty'))
  if (!el) return padTop()
  return Math.max(0, Math.round(el.getBoundingClientRect().top))
}

function fitWindow() {
  if (!dataSeen) return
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
  /*
   * 宽度按整首最宽一句定死，不跟着当前这句收放：以前长句→短句窗口会缩回去、再遇到长句又撑开，
   * 整块歌词像在“一伸一缩地跳”。现在一首歌内宽度恒定，短句只是两侧多留白，换句只有文字在变。
   */
  const hugW = songWidth > 0 ? songWidth : textW
  const needW = Math.max(
    Math.min(Math.round(LYRICS_MIN_W * scale), capW),
    Math.min(capW, Math.ceil(hugW + px * 2 + 4 + spread)),
  )
  const curW = window.outerWidth || 0
  const curH = window.outerHeight || 0
  // 拖动中不改尺寸：窗口会被系统撑大，按当前宽度算只会越算越大；松手后的下一句再对齐。
  const w = dragging ? Math.max(curW, MIN_CONTENT_W) : Math.max(needW, MIN_CONTENT_W)
  // 3px 迟滞：文字高度的小数舍入不该每句都触发一次 resize；窗口边缘动 1-2px 肉眼看不出，
  // 但每次动都会让贴边时的文字中心挪一格，累积起来就成了“左右晃动”。
  const nextW = Math.abs(w - curW) < 3 ? curW : Math.min(w, capW)
  // 顺序很重要：先按目标宽度定字号，再量高度。
  // 反过来的话，量到的是“刚被旧宽度压小”的那一版字高，窗口会永远慢一拍。
  fitAll(nextW - px * 2)
  /*
   * 交错布局按整首歌里最高的双行定高，不按“当前这一句”实测：有译文的句子更高，
   * 末句又只剩一行；逐句 fit 会让透明窗在换句时反复 setBounds 重新合成，看起来就是闪。
   * 居中/单行布局的槽位本来就固定，按实测高度贴边即可。
   */
  const measuredPairH = pairHeight()
  const pairH = layout === 'double' ? Math.max(measuredPairH, songMaxPairH) : measuredPairH
  if (layout === 'double' && pairH > songMaxPairH) songMaxPairH = pairH
  const content = Math.ceil(pairH + padTop() + padBottom() + 2)
  const availH = (scr.availHeight || 1000) - 80
  const rawH = content
  const h = Math.min(rawH, availH)
  const nextH = Math.abs(h - curH) < 2 ? curH : h
  // 锁定切换只改 padding，宽高可能都落在迟滞内，但 contentTop 会从 14 跳到 40；
  // 它也要参与去重，否则主进程拿不到新的文字偏移，锁定这一下就会把字推下去。
  const top = contentTop()
  if (nextW === lastFitW && nextH === lastFitH && top === lastContentTop) return
  lastFitW = nextW
  lastFitH = nextH
  lastContentTop = top
  if (window.lyricsAPI?.fit) window.lyricsAPI.fit({ width: nextW, height: nextH, contentTop: top })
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
  // 自愈：窗口尺寸不总是靠 fit 事件维持——DPI 切换、系统改窗口或其他残留
  // 都可能留下一块比文字大一圈的透明框。鼠标一进来就按当前文字重新贴合一次，
  // 差 8px 以上才动。加 800ms 冷却：锁定切换会先改 padding，若这里跟着每 30ms
  // 重排一次 fitAll，宽度会在两档之间来回，看起来就是“字一直左右晃”。
  if (d.over && !dragging) {
    const wantH = contentHeight()
    const now = performance.now()
    if (Math.abs((window.outerHeight || 0) - wantH) > 8 && now - lastHealAt > 800) {
      lastHealAt = now
      forceFit()
    }
  }
})
