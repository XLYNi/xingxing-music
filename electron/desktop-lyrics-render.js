// 桌面歌词窗 · 歌词 DOM 渲染：两个常驻槽位、逐字 span。
/*
 * 双行是“两个槽位 + 当前句交替”：上槽左起、下槽缩进 4 字，每换一句当前句在上下槽之间交替，
 * 金色跟着行号落到对应的槽里（不再钉死在上槽）。
 * 换句时两个槽的文字都换，位置骨架不变，没有入场动画。
 */
let lyricPair = /** @type {HTMLElement | null} */ (null)
/** @type {HTMLElement[]} */
let lyricSlots = []
let lyricTrans = /** @type {HTMLElement | null} */ (null)
/*
 * 最近一包整份歌词。主窗的行号跟着 4 Hz 的 timeupdate 走，推到浮窗时已经晚了 80~250ms：
 * 换行那一下第一字已经唱掉一截，金色才从行首开始描，看起来就是“逐字跟不上声音”。
 * 浮窗自己有 60/165 Hz 的逐字钟，按同一套“最后一句 time<=now”的规则在本机提前换行。
 */
let lastLyricData = /** @type {DesktopLyricsData | null} */ (null)

function dropLyricPair() {
  lyricPair = null
  lyricSlots = []
  lyricTrans = null
}

function ensureLyricPair() {
  if (lyricPair && lyricTrans && lyricSlots.length === 2) return
  lyricPair = document.createElement('div')
  lyricPair.className = 'pair'
  lyricSlots = [document.createElement('div'), document.createElement('div')]
  for (const el of lyricSlots) {
    el.className = 'line'
    lyricPair.appendChild(el)
  }
  lyricTrans = document.createElement('div')
  lyricTrans.className = 'line trans'
  lyricPair.appendChild(lyricTrans)
  view.replaceChildren(lyricPair)
}

/** @param {LyricsChar[]} chars */
function charsHtml(chars) {
  return chars
    .map((c) => '<span class="ch" data-ch="' + escAttr(c.text) + '">' + esc(c.text) + '</span>')
    .join('')
}

/**
 * 写一个槽位。内容相同就完全不动 DOM，只改角色类；这是换句不闪的关键。
 * @param {HTMLElement} el
 * @param {'cur'|'next'} role
 * @param {string} text
 * @param {LyricsChar[]} chars
 * @param {boolean} playing
 */
function writeSlot(el, role, text, chars, playing) {
  const sig = text + '\u0000' + (chars ? chars.length : 0)
  if (el.dataset.sig !== sig) {
    el.dataset.sig = sig
    el.innerHTML = chars.length ? charsHtml(chars) : esc(text)
    const spans = /** @type {NodeListOf<HTMLElement>} */ (el.querySelectorAll('.ch'))
    for (const span of spans) span.style.setProperty('--chp', '0%')
  }
  el.dataset.text = text
  el.hidden = !text
  el.className =
    'line ' +
    role +
    (role === 'cur' && chars.length ? ' has-chars' : '') +
    (role === 'cur' && !playing ? ' is-paused' : '')
}

/**
 * QRC / YRC 的逐字轴会在字与字之间塞纯空格占位（唱完一个字到下一个字之间的停顿），
 * 这些空格不是歌词正文。直接把它们作为 .ch 画出来，会让下槽行宽多出几十像素，
 * fitLine 只能整行降字号；同一首歌里空格占位多的句子就比别的句子小一号。
 *
 * 这里按 line.text 重建显示用的字符序列：
 * - 文本里没有的空格全部丢掉；
 * - 文本里真实存在的空格保留一处，时间取下一个可见字的起点；
 * - 可见字沿用原始逐字时间，原始 token 里带多个字符时按字符均分时间。
 *
 * @param {LyricsLine} line
 * @param {LyricsLine | null | undefined} nextLine
 * @returns {LyricsChar[]}
 */
function alignCharsForText(line, nextLine) {
  const text = Array.from(String(line.text || ''))
  const raw = Array.isArray(line.chars) ? line.chars : []
  /** @type {LyricsChar[]} */
  const timed = []
  for (const c of raw) {
    const parts = Array.from(String(c.text || ''))
    const n = parts.length
    if (!n) continue
    const start = Number(c.start)
    const dur = Number(c.dur)
    for (let j = 0; j < n; j++) {
      const ch = parts[j]
      if (/\s/.test(ch)) continue
      timed.push({
        text: ch,
        // 同一个 token 里多个字符时没有独立时间，按 token 时长均分，至少不把它们挤到同一点。
        start: Number.isFinite(start) ? start + (Number.isFinite(dur) ? (dur * j) / n : 0) : 0,
        dur: Number.isFinite(dur) ? dur / n : 0,
      })
    }
  }
  const lineStart = Number(line.time)
  const lineEnd = Number(line.end ?? nextLine?.time)
  const from = Number.isFinite(lineStart) ? lineStart : 0
  const to = Number.isFinite(lineEnd) && lineEnd > from ? lineEnd : from + text.length * 0.5
  const step = Math.max(0.08, (to - from) / Math.max(1, text.length))
  let cursor = 0
  /** @type {LyricsChar[]} */
  const out = []
  for (const ch of text) {
    if (/\s/.test(ch)) {
      const next = timed[cursor]
      const prev = out[out.length - 1]
      const nextStart = next ? Number(next.start) : NaN
      const prevStart = prev ? Number(prev.start) : NaN
      const start = Number.isFinite(nextStart)
        ? Math.max(0, nextStart - 0.01)
        : Number.isFinite(prevStart)
          ? prevStart + (Number(prev?.dur) || 0)
          : from
      out.push({ text: ch, start, dur: 0 })
      continue
    }
    const hit = timed[cursor]
    if (hit) {
      // 文本是唯一显示依据：即使某平台 token 对不齐，也输出文本里的字，只借它的起点。
      out.push({ text: ch, start: hit.start, dur: hit.dur })
      cursor++
    } else {
      out.push({ text: ch, start: from + out.length * step, dur: step })
    }
  }
  return out
}

/** 取一行的逐字轴；没有精确轴时按本句到下一句的时间均分。 @param {LyricsLine | null | undefined} line @param {LyricsLine | null | undefined} nextLine @returns {LyricsChar[]} */
function charsFor(line, nextLine) {
  if (!line || !line.text) return []
  if (Array.isArray(line.chars) && line.chars.length > 0) return alignCharsForText(line, nextLine)
  const start = Number(line.time)
  const end = Number(line.end ?? nextLine?.time)
  const from = Number.isFinite(start) ? start : 0
  const to =
    Number.isFinite(end) && end > from ? end : from + Array.from(String(line.text || '')).length * 0.5
  return estimateChars(line.text, from, to)
}

/** @param {string} title @param {string} tip @param {boolean} [playing] */
function showEmpty(title, tip, playing = false) {
  clearCharState()
  dropLyricPair()
  view.innerHTML = '<div class="empty"><h3>' + esc(title) + '</h3><p>' + esc(tip) + '</p></div>'
  // 空态没有逐字轴，不会走 render 末尾的 setPlayIcon；这里补一次，暂停/播放在前奏、加载中也要正确。
  setPlayIcon(!!playing)
}

/** @param {DesktopLyricsData | null | undefined} d */
function render(d) {
  if (!d) return
  // 歌词窗只跟随自己的调色板，不再接受主窗主题：浅色主题下的深蓝字与
  // 这套逐字填色/描边叠在一起会失真，统一固定为窗内的一套配色。
  // 主窗把歌词偏移叠在 time 里；chars 的时间轴是原始音频时间，换算时先剔掉偏移。
  clockOffset = Number(d.offset) || 0
  view.dataset.layout = layout
  const lines = d.lines || []
  // 空包（切歌加载中/暂无歌词）不能留着上一首的行时间，否则逐字钟会按旧行本地换行。
  lastLyricData = lines.length ? d : null
  // 整首歌的字号只在这里定一次：换句不再按单句重收，避免长句切短句时字号跳一下。
  ensureSongSize(lines, d.key)
  // 窗口尺寸跟着这一包内容走：宽按当前这两句实测，高按整首最高双行定。
  dataSeen = true
  if (!lines.length) {
    lastIndex = -2
    curText = ''
    nextText = ''
    transText = ''
    showEmpty(d.title || '桌面歌词', d.loading ? '正在加载歌词…' : '暂无歌词 · 拖动顶部移动窗口', !!d.playing)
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
    showEmpty(d.title || '桌面歌词', d.playing ? '♪ 前奏 / 间奏…' : '已暂停', !!d.playing)
    fitWindow()
    return
  }
  const cur = /** @type {LyricsLine} */ (lines[i] || {})
  const next = i + 1 < lines.length ? lines[i + 1] : null
  const after = i + 2 < lines.length ? lines[i + 2] : null
  const hasNext = !!(next && next.text)
  const hasTrans = !!(cur.trans && String(cur.trans).trim())
  // 这一组的文字先记下来：fitWindow 量宽用它，不依赖 DOM 文本（逐字 span 拼出来的一样长）
  curText = String(cur.text || '')
  nextText = hasNext ? String(next.text || '') : ''
  transText = hasTrans ? String(cur.trans || '') : ''
  // 两个槽位都按逐字 span 建：这样下一句被提升为当前句时不需要重建 DOM，只换角色类。
  const chars = charsFor(cur, next)
  const nextChars = hasNext ? charsFor(next, after) : []
  const hasChars = chars.length > 0
  // 没有下一句时，当前句不硬挂在左上；居中/单行/双行三种布局都要能吃这张状态。
  const solo = !hasNext
  // 双行/居中双行：用行号奇偶决定当前句落在上槽还是下槽；单行和末句（solo）不分槽。
  const flip = (layout === 'double' || layout === 'center') && !solo && i % 2 === 1
  lyricFlipped = flip
  const resetProgress = i !== lastIndex
  if (resetProgress) lastTime = -1
  lastIndex = i
  clockPlaying = !!d.playing
  ensureLyricPair()
  if (!lyricPair || !lyricTrans) return
  lyricPair.classList.toggle('is-solo', solo)
  lyricPair.classList.toggle('is-flip', flip)
  const curSlot = flip ? lyricSlots[1] : lyricSlots[0]
  const nextSlot = flip ? lyricSlots[0] : lyricSlots[1]
  writeSlot(curSlot, 'cur', curText, chars, !!d.playing)
  writeSlot(nextSlot, 'next', nextText, nextChars, !!d.playing)
  lyricTrans.hidden = !hasTrans
  lyricTrans.textContent = hasTrans ? String(cur.trans || '') : ''
  setPlayIcon(!!d.playing)
  charEls = hasChars ? /** @type {HTMLElement[]} */ (Array.from(curSlot.querySelectorAll('.ch'))) : null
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
  /*
   * 拖动中窗口尺寸被钉住，fitWindow 会直接 return；但这一包可能换成更长的一句。
   * 不重排字号就会沿用上一句的行宽，长句被省略号截断。这里只按钉住的宽度重排文字，不改窗口。
   */
  if (dragging && lyricPair) fitAll(Math.max(1, Math.round(lyricPair.getBoundingClientRect().width)))
  /*
   * 换句只重量一次尺寸。字号/槽位样式由菜单、设置、缩放各自在变更时应用，
   * 这里不再每句重复跑 applyFont/applyLayout：它们会再各做一轮 fitAll，
   * 同一帧里把 font-size/width 连续写三遍，长句短句交替时容易看出闪。
   */
  fitWindow()
}
/*
 * 行号本地补进：主窗的行号由 4 Hz 的 timeupdate 推动，实测切行比行时间晚 80~250ms，
 * 换行那一下第一字已经唱掉一截，金色才从行首开始描，看起来就是“逐字跟不上声音”。
 * 浮窗自己有高帧率的逐字钟，按和 findLyricIndex 相同的“最后一句 time <= now”规则本地换行。
 * 只向前补：向后 seek 等主窗下一包，避免两边对着跳。
 */
/** @param {number} now @returns {boolean} */
function advanceIndexByClock(now) {
  const d = lastLyricData
  if (!d || !Array.isArray(d.lines) || !d.lines.length) return false
  let next = -1
  for (let k = 0; k < d.lines.length; k++) {
    const t = Number(d.lines[k] && d.lines[k].time)
    if (!Number.isFinite(t)) continue
    if (t > now) break
    next = k
  }
  if (next <= lastIndex || next < 0) return false
  render({ ...d, index: next, time: now })
  return true
}
