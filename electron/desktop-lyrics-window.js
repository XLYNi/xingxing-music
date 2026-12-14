// 桌面歌词窗 · 窗口贴合：量字、尺寸收放、resize 与主进程事件订阅。
/*
 * 窗口贴着内容：宽度包住当前这一组两句（含译文），高度包住文字。
 * 不再按整首歌最长一句定宽——那样短句时两侧会空出大条透明区域，窗口也贴不到屏幕边。
 * 换句即收放，主进程按“贴哪边钉哪边”的锚点重算 x：贴左时长右、贴右时长左，贴住的那条边不动。
 * 控制条只在悬停的那一下占位置：平时窗口底边就是文字底，悬停时向下长出一条 44 的条带。
 */
const LYRICS_MIN_W = 280
/*
 * 交错布局下槽的缩进量（字宽倍数）：4 个字宽。量宽和 CSS 的 margin-left 都从这里出发，
 * 只改这一个数就能整体收放错位，两处不会算出不同的值。
 */
const STAGGER_CHARS = 4
/*
 * 当前句是否落在下槽（render 按行号奇偶写入）。下槽永远缩进 4 字，但缩进的那行
 * 有时是当前句、有时是下一句，量宽和 fitAll 的可用宽都要按这个开关分配。
 */
let lyricFlipped = false
/*
 * 宽度上限不跟 scale 走，而且必须 ≤ 主进程 LYRICS_MAX_W(1500)：两边上限不一致时，渲染层按 2000 宽度预演字号、主进程却只能给到 1500，
 * 字会按“更宽的窗口”排版然后被窗口裁掉一截。上限也夹到屏幕可用宽度以内。
 */
const LYRICS_MAX_W = 1400
let lastFitW = 0
let lastFitH = 0
let lastContentTop = 0
let lastHealAt = 0
let lastBarBand = false
/*
 * 控制条淡出（--t-hover 120ms）走完再收窗口。悬停一消失就立刻缩 34px，
 * 会把正在淡出的控制条整条裁掉——看上去是“啪”地断头，而不是淡下去。
 * 顺带当防抖用：鼠标贴着窗口边缘来回抖时，不会每 30ms 收放一次窗口。
 */
let barHideTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null)
const BAR_HIDE_DELAY = 150
/*
 * 整首歌统一字号：以前每次换句都按当前这句重新收字，长句 20px、下一句短就跳回 36px，
 * 一句一个字号，看起来就是“换句时跳着放大”。现在切歌时先按整首最长的一句算出
 * 全曲能用的最大字号，之后所有句子都用它，换句只改窗口宽度、不再改字号。
 */
let songKey = ''
let songCurSize = 0
/** 最近一包歌词的原文与 key：缩放/字号档变化时按新基准重算整首字号。 */
let lastSongLines = /** @type {Array<{ text?: string, trans?: string }>} */ ([])
let lastSongKey = ''
/*
 * 整首歌里出现过的最大双行高度。同一首歌内只增不减：有译文的句子比没译文的高，
 * 末句没有下一句又只剩一行；如果每句都按当次实测高度去 fit，窗口会在换句时
 * 一次次 setBounds 重新合成——透明窗上就是肉眼可见的“闪一下/抬一下”。
 * 多出来的部分是透明留白，不影响可读性，换来的是一首歌内窗口完全静止。
 */
let songMaxPairH = 0

/**
 * 版权/词曲/编曲/OP/发行等 LRC 元数据不是演唱正文，却可能整行 60+ 字。
 * 如果它们参与整首统一字号的计算，会把整首歌都压到最小字号；这里只识别
 * 行首的元数据标签和整行括号声明，避免误伤正文里恰好出现“词”“曲”的歌词。
 * @param {string} text
 * @returns {boolean}
 */
function isLyricMetaLine(text) {
  const s = String(text || '').trim()
  if (!s) return true
  if (s.length > 30 && /^[【(（]/.test(s) && /[】)）]$/.test(s)) return true
  if (
    /^(?:作词|作曲|编曲|词|曲|演唱|原唱|翻唱|制作人|出品人?|监制|统筹|混音|母带|和声|吉他|贝斯|录音|音频编辑|封面|设计|策划|推广|发行|版权|OP|SP)\s*(?:[：:（(])/i.test(
      s,
    )
  )
    return true
  return /^(?:未经|本作品|版权方)/.test(s) && /(?:许可|授权|翻唱|翻录|版权|人工智能|AI)/i.test(s)
}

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
  // 记下最近一包歌词：滚轮缩放/字号档变化时没有新歌词包，也要能按新基准重算整首字号。
  lastSongLines = lines || []
  lastSongKey = String(key || '')
  // 空歌词包（刚切歌、加载中）不占 key、也不沿用上一首的宽度和字号：
  // 否则真正的歌词到达时会被当成同一首歌直接跳过，整首停在“没有基准”的状态。
  if (!lines || !lines.length) {
    songKey = ''
    songCurSize = 0
    songMaxPairH = 0
    return
  }
  // scale、字号档与排版模式直接决定字号基准，滚轮/档位/双行切换都要重算。
  // 排版也要编进 key：双行要为下槽 4 字缩进预留宽度，单行不需要；漏掉 layout 会把双行算出的偏小字号一直带到单行。
  const k = String(key || '') + '@' + scale + '#' + fontLevel + '!' + layout
  if (k === songKey && songCurSize > 0) return
  songKey = k
  // 换歌/改缩放后重新累计最高双行，上一首的留白不沿用。
  songMaxPairH = 0
  const scr = window.screen || {}
  const capW = Math.max(300, Math.min(LYRICS_MAX_W, (scr.availWidth || 1600) - 40))
  const max = currentFontSize()
  /*
   * 交错布局下槽整行缩进 STAGGER_CHARS 个字：整首最长的一句也得给缩进让位，
   * 否则它排到窗口上限时，轮到它当下槽就会被右缘裁掉一截。按基准字号（最宽的情形）预留。
   */
  const staggerReserve = layout === 'double' ? Math.round(max * STAGGER_CHARS) : 0
  const avail = Math.max(80, capW - padX() * 2 - staggerReserve)
  const min = Math.max(10, Math.round(16 * scale))
  // 版权声明、词曲编曲、OP、发行等元数据行不参与演唱字号基准；
  // 否则它们的长文本会把整首歌压到最小字号。
  const sizingLines = (lines || []).filter((line) => line && !isLyricMetaLine(line.text || ''))
  let size = max
  for (const line of sizingLines.length ? sizingLines : lines || []) {
    const text = String(line && line.text ? line.text : '')
    if (!text) continue
    const s = fitSizeFor(text, max, min, avail)
    if (s < size) size = s
  }
  songCurSize = size
}
/*
 * 滚轮缩放/字号档变化：此刻没有新的歌词包，ensureSongSize 的 key 变了但没人调用它，
 * 整首字号会停在旧档位上（放大时窗口先变大、字要等下一包歌词才跳大）。
 * 这里用最近一包歌词按新基准重算一次，让“手势这一下的字号”当场生效。
 */
function refreshSongSize() {
  ensureSongSize(lastSongLines, lastSongKey)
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
/*
 * 控制条只在悬停时浮出，所以底边平时贴着文字：留 10 给描边和字的下缘。
 * 悬停时向下长出一条 44 的控制条带，字的位置由 text-top 锚点保持不动。
 * 锁定态例外：解锁胶囊的命中区一直落在底部这条带里，带子必须常驻，否则胶囊浮出/
 * 收回会让窗口高度和命中区来回追（缩下去胶囊离开光标、又缩回去）。
 * 这里必须和 desktop-lyrics-base.css 里 #view 的 padding-bottom 两档一致，否则主进程算的高度和页面排版对不上。
 */
function barBandVisible() {
  const cls = document.body.classList
  if (cls.contains('is-locked')) return true
  return cls.contains('is-hover')
}
function padBottom() {
  return Math.round((barBandVisible() ? 44 : 10) * scale)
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

/* 这一组文字里最宽的一条决定窗口宽度。按“实际会用的字号”量：整首统一字号可能比基准小，
   用基准量会量出一个比字更宽的窗，贴到屏幕边时右边又空一截。单行排版只有当前句要算。 */
/**
 * 交错布局下槽的缩进量：STAGGER_CHARS 个字宽，按设置里的基准字号（currentFontSize）算。
 * 不能取 .cur 实际渲染后的字号：长句降一档，--stagger 就从 168 变 160，下槽整行横跳 8px；
 * 缩进还会反哺窗口宽度，形成“窗口收窄 → 降档 → 缩进变小 → 窗口再变”的循环。
 * 基准字号只随字号档/缩放变，换句、换歌都不变，所以同一首歌里缩进是死数。
 */
function staggerPx() {
  return Math.round(currentFontSize() * STAGGER_CHARS)
}

function pairTextWidth() {
  const base = currentFontSize()
  const curMax = songCurSize > 0 ? Math.min(songCurSize, base) : base
  const ratio = base > 0 ? curMax / base : 1
  let w = measureText(curText, curMax)
  if (layout !== 'single') {
    // 双行同一字号（fitAll 会把两句拉平），下一句也按 curMax 量，字重同样是 700。
    const curW = w
    const nextW = measureText(nextText, curMax, 700)
    /*
     * 双行固定两槽：上槽不缩进、下槽整行缩进 4 字，当前句按行号奇偶在上下槽交替。
     * 窗口要包住缩进那行的右缘，否则缩进行的末尾被裁成省略号；只有一行（solo）时不加缩进。
     */
    const stagger = layout === 'double' && nextText ? staggerPx() : 0
    if (stagger > 0) {
      w = lyricFlipped ? Math.max(curW + stagger, nextW) : Math.max(curW, nextW + stagger)
    } else {
      w = Math.max(curW, nextW)
    }
    w = Math.max(w, measureText(transText, Math.round(currentTransSize() * ratio)))
  }
  // 空态（加载中/暂无歌词/前奏间奏）没有歌词文本：按 .empty 里的歌名和提示量宽。
  // 它们的字号已经跟歌词同档，不量就会停在最小宽度，字被窗口裁成两三行。
  if (!curText && !nextText && !transText) {
    const h = /** @type {HTMLElement | null} */ (view.querySelector('.empty h3'))
    const p = /** @type {HTMLElement | null} */ (view.querySelector('.empty p'))
    const title = h && h.textContent ? h.textContent : ''
    const tip = p && p.textContent ? p.textContent : ''
    w = Math.max(w, measureText(title, currentFontSize(), 700), measureText(tip, currentFontSize(), 700))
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
   * 拖动中一律不重量。窗口此刻会被系统一点点改大（1.5 倍 DPI 上实测 6 段来回 +48px），这里如果按“当前宽度”重排字号，
   * 字会跟着窗口来回跳；松手再缩回——手感正是“越拖字越大”。
   */
  if (dragging) return
  // 缩进量写进 --stagger：CSS 的 margin-left 和下面的量宽必须用同一个数字，否则窗口会比字窄、下槽末尾被裁。
  document.documentElement.style.setProperty('--stagger', `${staggerPx()}px`)
  const textW = pairTextWidth()
  const px = padX()
  const scr = window.screen || {}
  const capW = Math.max(300, Math.min(LYRICS_MAX_W, (scr.availWidth || 1600) - 40))
  /*
   * 宽度包住“当前这一组两句”，不再按整首歌最长一句定死：那样短句时两侧会空出大条透明区域，
   * 窗口也贴不到屏幕边。换句时窗口按主进程的锚点收放（贴哪边钉哪边），字本身不横移。
   */
  const hugW = textW
  /*
   * 余量给到 10：canvas 量宽和真实排版有 2~4px 出入（描边、尾随字距、空格取整），
   * 只留 4 时下槽那句话常年卡在“差两三像素放不下”，fitAll 就把它降一档字号，
   * 出现一行 42、一行 40。多这 6px 透明宽度换两行同字号是划算的。
   */
  const needW = Math.max(
    Math.min(Math.round(LYRICS_MIN_W * scale), capW),
    Math.min(capW, Math.ceil(hugW + px * 2 + 10)),
  )
  const curW = window.outerWidth || 0
  // 拖动中不改尺寸：窗口会被系统撑大，按当前宽度算只会越算越大；松手后的下一句再对齐。
  const w = dragging ? Math.max(curW, LYRICS_MIN_W * scale) : needW
  /*
   * 3px 迟滞的基准必须是“上一次报给主进程的目标宽度”，不能拿 window.outerWidth：
   * 1.5 倍 DPI 上 DIP 要落到物理像素（593 DIP = 889.5px），系统回报的 outerWidth 会在目标值附近 ±1 摆动；
   * 拿它当基准就成了“setBounds → resize 事件 → 用现宽再报一次 → 又 setBounds”的死循环，
   * 贴右边时左缘跟着 ±2 来回抖。基准放在 lastFitW 上，差在迟滞内就原样复用、不再发 fit。
   */
  const nextW = lastFitW > 0 && Math.abs(w - lastFitW) < 3 ? lastFitW : Math.min(w, capW)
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
  // 高度同理：迟滞基准放在 lastFitH，别让物理像素取整把窗口高度也卷进循环。
  const nextH = lastFitH > 0 && Math.abs(h - lastFitH) < 2 ? lastFitH : h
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
  // 拖动中不直接用主窗整包：主窗的行号会晚 80~250ms，直接覆盖会把浮窗本地已经提前换好的下一句倒回去。
  // 换句交给 advanceIndexByClock 按当前歌词钟完成；最新整包先存着，松手后再补齐。
  if (dragging) {
    pendingData = d
    // 同一首歌的行号包可以等松手；但切歌是整份歌词替换，继续显示上一首会明显错歌。
    // 新 key（或当前根本没有歌词）时立刻换内容，仍保持钉住的窗口宽度。
    const incomingKey = d && d.key ? String(d.key) : ''
    const currentKey = lastLyricData && lastLyricData.key ? String(lastLyricData.key) : ''
    if (!lastLyricData || (incomingKey && incomingKey !== currentKey) || (!incomingKey && currentKey))
      render(d)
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
  // 控制条带是“悬停才长出来”的：状态一变就重贴合，不等下面 8px / 800ms 的自愈。
  // 长高要立刻——控制条得先有落位的地方；收起要等淡出（BAR_HIDE_DELAY）走完，
  // 否则窗口先缩、动画后走，淡出会被窗口底边直接裁断。
  const band = barBandVisible()
  if (band !== lastBarBand) {
    lastBarBand = band
    if (barHideTimer) {
      clearTimeout(barHideTimer)
      barHideTimer = null
    }
    if (dragging) {
      // 拖动中一律不改尺寸（见 fitWindow 开头）；松手后的自愈会补一次贴合。
    } else if (band) {
      forceFit()
    } else {
      barHideTimer = setTimeout(() => {
        barHideTimer = null
        if (!barBandVisible() && !dragging) forceFit()
      }, BAR_HIDE_DELAY)
    }
  }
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
