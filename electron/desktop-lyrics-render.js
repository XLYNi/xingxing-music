// 桌面歌词窗 · 歌词 DOM 渲染：整句替换、逐字 span、槽位交替。
/** @param {DesktopLyricsData | null | undefined} d */
function render(d) {
  if (!d) return
  // 歌词窗只跟随自己的调色板，不再接受主窗主题：浅色主题下的深蓝字与
  // 这套逐字填色/描边叠在一起会失真，统一固定为窗内的一套配色。
  // 主窗把歌词偏移叠在 time 里；chars 的时间轴是原始音频时间，换算时先剔掉偏移。
  clockOffset = Number(d.offset) || 0
  view.dataset.layout = layout
  const lines = d.lines || []
  // 整首歌的字号只在这里定一次：换句不再按单句重收，避免长句切短句时字号跳一下。
  ensureSongSize(lines, d.key)
  // 窗口尺寸跟着这一包内容走：宽按当前这两句实测，高按这组文字实测。
  dataSeen = true
  if (!lines.length) {
    lastIndex = -2
    curText = ''
    nextText = ''
    transText = ''
    clearCharState()
    view.innerHTML =
      '<div class="empty"><h3>' +
      esc(d.title || '桌面歌词') +
      '</h3><p>' +
      esc(d.loading ? '正在加载歌词…' : '暂无歌词 · 拖动顶部移动窗口') +
      '</p></div>'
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
  // 只有换句才播入场动画：暂停/恢复、译文更新这类同句重绘不该整块闪一遍。
  const resetProgress = i !== lastIndex
  const curHtml =
    '<div class="line cur' +
    (d.playing ? '' : ' is-paused') +
    (hasChars ? ' has-chars' : '') +
    (resetProgress ? ' is-enter' : '') +
    '" data-text="' +
    escAttr(cur.text) +
    '">' +
    curInner +
    '</div>'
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
