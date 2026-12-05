/*
 * CSS 解析器（正确处理多行选择器组的最终版）。
 *
 * 之前的 bug：
 *   .nav-label,
 *   .nav-foot,
 *   .nav-dot {
 *     display: none;
 *   }
 * 这种「选择器跨多行」的规则，逐行正则匹配 `xxx {` 时第一行没有 `{`，
 * 整个块被静默跳过 —— 79 条声明就这么丢的。
 *
 * 正确做法：先把整个文件的「规则头」累积到遇到 `{` 为止，再读声明体到配平的 `}`。
 */

/** 拆分逗号选择器组，忽略括号/属性/引号内的逗号。 */
export function splitSelectorList(selector) {
  const out = []
  let depth = 0
  let cur = ''
  let quote = ''
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (quote) {
      cur += ch
      if (ch === quote && selector[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      cur += ch
      continue
    }
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out.filter(Boolean)
}

/**
 * 归一化声明值，供「重组前后等价」类断言使用。
 *
 * 只抹掉 CSS 语法里没有语义的空格：函数括号内侧、逗号两侧。Prettier 会按风格
 * 把 `rgba( 74, 68, 92, 0.82 )` 改成 `rgba(74, 68, 92, 0.82)`，两者渲染完全一致，
 * 但直接比字符串会误报。
 *
 * 刻意不动的：运算符两侧空格（`calc(100% - 96px)` 少一个空格就失效）、
 * 函数名与 `(` 之间的空格（`solid rgba(...)` 里那个空格属于前一个值）、
 * 引号内的一切内容（`content: "a ( b )"` 必须逐字保留）。
 * @param {string} input
 */
export function normalizeCssValue(input) {
  const text = String(input).replace(/\s+/g, ' ').trim()
  let out = ''
  let quote = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      out += ch
      if (ch === quote && text[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      out += ch
      continue
    }
    if (ch === '(') {
      out += ch
      while (text[i + 1] === ' ') i++
      continue
    }
    if (ch === ')' || ch === ',') {
      out = out.replace(/\s+$/, '')
      out += ch
      if (ch === ',') while (text[i + 1] === ' ') i++
      continue
    }
    out += ch
  }
  return out
}

/** 解析声明体（支持多行值与 calc）。 */
export function parseDecls(bodyText) {
  const out = []
  const text = bodyText.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  let i = 0
  const n = text.length
  while (i < n) {
    while (i < n && /[\s;]/.test(text[i])) i++
    if (i >= n) break
    const propStart = i
    while (i < n && text[i] !== ':') i++
    if (i >= n) break
    const prop = text.slice(propStart, i).trim()
    if (!prop || !/^[-a-z][\w-]*$/i.test(prop)) {
      while (i < n && text[i] !== ';') i++
      continue
    }
    i++
    const valStart = i
    let depth = 0
    let quote = ''
    while (i < n) {
      const ch = text[i]
      if (quote) {
        if (ch === quote && text[i - 1] !== '\\') quote = ''
        i++
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        i++
        continue
      }
      if (ch === '(' || ch === '[') depth++
      else if (ch === ')' || ch === ']') depth--
      else if (ch === ';' && depth === 0) break
      i++
    }
    let raw = text.slice(valStart, i).trim()
    let important = false
    if (/!important$/i.test(raw)) {
      important = true
      raw = raw.replace(/!important$/i, '').trim()
    }
    const value = normalizeCssValue(raw)
    if (value) out.push({ prop, value, important })
    if (i < n && text[i] === ';') i++
  }
  return out
}

/**
 * 解析 CSS 文本为规则块序列。
 *
 * @param {string} text
 * @param {string} file
 * @param {string} layer
 * @param {(sel: string) => string} domainOf
 */
export function parseCss(text, file, layer, domainOf) {
  // 注释替换成等量空白（保留换行以维持行号）
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const blocks = []
  const stack = []
  let i = 0
  const n = clean.length
  const mediaCond = () =>
    stack
      .filter((s) => s.kind !== 'layerwrap')
      .map((s) => `${s.kind}:${s.cond}`)
      .join(' && ')

  /** 从 i 起跳到匹配的 }，返回 [bodyStart, closeIndex]；i 指向 { 之后 */
  function scanBody(start) {
    let depth = 1
    let j = start
    let quote = ''
    while (j < n) {
      const ch = clean[j]
      if (quote) {
        if (ch === quote && clean[j - 1] !== '\\') quote = ''
        j++
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        j++
        continue
      }
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) return [start, j]
      }
      j++
    }
    return [start, n]
  }

  while (i < n) {
    // 跳过空白与分号
    while (i < n && /[\s;]/.test(clean[i])) i++
    if (i >= n) break

    // 关闭块
    if (clean[i] === '}') {
      if (stack.length) stack.pop()
      i++
      continue
    }

    // 累积规则头直到遇到 { 或 ;
    const headStart = i
    let j = i
    let quote = ''
    let parenDepth = 0
    while (j < n) {
      const ch = clean[j]
      if (quote) {
        if (ch === quote && clean[j - 1] !== '\\') quote = ''
        j++
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        j++
        continue
      }
      if (ch === '(' || ch === '[') parenDepth++
      else if (ch === ')' || ch === ']') parenDepth--
      else if (ch === '{' && parenDepth === 0) break
      else if (ch === ';' && parenDepth === 0) break
      j++
    }
    if (j >= n) break

    const head = clean.slice(headStart, j).replace(/\s+/g, ' ').trim()
    const lineOfHead = clean.slice(0, headStart).split('\n').length

    // 分号结尾：@import / @charset 之类的语句
    if (clean[j] === ';') {
      i = j + 1
      continue
    }

    // 进入块：clean[j] === '{'
    const bodyStart = j + 1

    // at-rule?
    if (head.startsWith('@')) {
      const m = /^@(media|supports|container)\s*([\s\S]*)$/.exec(head)
      if (m) {
        stack.push({ kind: m[1], cond: m[2].trim() })
        i = bodyStart
        continue
      }
      const lw = /^@layer\s*([\w.]*)$/.exec(head)
      if (lw) {
        stack.push({ kind: 'layerwrap', name: lw[1] })
        i = bodyStart
        continue
      }
      const kf = /^@keyframes\s+([\w-]+)$/.exec(head)
      if (kf) {
        const [bs, close] = scanBody(bodyStart)
        blocks.push({
          kind: 'keyframes',
          file,
          layer,
          media: mediaCond(),
          text: clean.slice(bodyStart, close).trim(),
          name: kf[1],
          selectors: ['@keyframes ' + kf[1]],
          domain: domainOf(''),
          line: lineOfHead,
        })
        i = close + 1
        // keyframes 不是 layerwrap，若前面有 @layer 包装仍在栈里，保留
        continue
      }
      // @font-face / @property 等：整块跳过
      const [, close2] = scanBody(bodyStart)
      i = close2 + 1
      continue
    }

    // 普通规则
    const [bs, close] = scanBody(bodyStart)
    const bodyText = clean.slice(bs, close)
    const selectors = splitSelectorList(head)
    const decls = parseDecls(bodyText)
    if (selectors.length && decls.length) {
      blocks.push({
        kind: 'rule',
        file,
        layer,
        media: mediaCond(),
        selectors,
        decls,
        line: lineOfHead,
      })
    }
    i = close + 1
  }

  return blocks
}
