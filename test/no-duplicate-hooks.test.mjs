/*
 * Hook 唯一性回归。
 *
 * 背景：App.jsx 从 962 行收敛到 346 行的那轮重构里，setSinkId 的 effect 被搬进
 * hooks/usePlayerDomain.js，但 App.jsx 里的旧副本没删。两份 effect 同时挂载，
 * 每次 EQ 重建都会调两次 setSinkId，失败时弹两条相同 toast。这种「搬走但没删」
 * 在行为上不报错、不崩、测试也全绿，只能靠读代码发现。
 *
 * 同一个病根也会落在 useMemo / useCallback / useState 上：
 *   - useMemo 重复 → 同一份派生计算跑两遍，依赖数组各自维护，容易不同步
 *   - useCallback 重复 → 两个不同引用但同行为的回调，破坏 memo 比较器
 *   - useState 重复 → 真正重复声明是 SyntaxError，编译器已经拦住；但「声明了
 *     却没人读」的死 state 是搬走消费者后留下的残留，语法上完全合法
 *
 * 判定方式：对 hook 调用体取「归一化指纹」后查重。归一化必须做到三件事，
 * 否则跨文件、跨格式化版本会漏检：
 *   1. 剥注释（块注释 + 行注释，行注释不能误伤 https://）
 *   2. 去空白与花括号（Prettier 会把 `if (x) y()` 改写成 `if (x) { y() }`）
 *   3. 去尾逗号（Prettier 按行宽决定 `...,]` 还是 `...]`）
 *
 * 不查的东西，以及为什么：
 *   - 跨文件同名 useState/useRef：不同组件的局部变量合法重名（selectMode、
 *     selected、ref、hostRef 实测就有 10 组），按名字查重 100% 误报
 *   - 同文件同依赖数组：拆成两段 effect 是常见且正确的写法
 *     （`[isPlaying, current]` 与 `[isPlaying]` 各有职责），实测 6 处全是合法
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'src')

/*
 * 已知合法的重复：`{ hook, files }`，files 是该指纹涉及的全部文件（相对 root）。
 * 空表示当前没有任何例外；新增例外前先确认两份都真的必须留，并写清原因。
 */
const ALLOWED = /** @type {Array<{ hook: string, files: string[], reason: string }>} */ ([])

/* 参与查重的 hook。setState 的 setter 不走这里，见下面单独的死 state 检查。 */
const HOOKS = ['useEffect', 'useMemo', 'useCallback']

/** @param {string} dir @param {string[]} [out] */
function walkJs(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkJs(full, out)
    else if (/\.(js|jsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

/** 去掉块注释与行注释；行注释不能误伤 `https://` 这类内容。 */
function stripComments(/** @type {string} */ source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/**
 * 归一化指纹：去空白、去花括号、去尾逗号、去单语句块的 return。
 *
 * 尾逗号要迭代到稳定，因为 `,[...],)` 里外层和内层都可能带。
 * 单语句块的 return 要去掉：`() => x` 与 `() => { return x }` 语义完全相同，
 * 但 Prettier 两种都保留，复制粘贴后可能落在不同形状上。
 * @param {string} body
 */
function fingerprint(body) {
  let out = body
    .replace(/[\s{}]/g, '')
    // 块里只有一个 return：箭头函数的表达式体与块体等价。
    .replace(/=>return(?=[^;]*?(?:,|\)|$))/g, '=>')
  let prev = ''
  while (out !== prev) {
    prev = out
    out = out.replace(/,(\)|\])/g, '$1')
  }
  return out
}

/**
 * 从 `hookName(` 之后的花括号起点做括号配平，取出整个参数列表。
 * 配平失败（源码被截断）返回 null。
 * @param {string} source
 * @param {number} openIndex `hookName` 后第一个 `(` 的下标
 */
function readCall(source, openIndex) {
  let depth = 0
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return source.slice(openIndex, i + 1)
    }
  }
  return null
}

/** @param {string} source @param {number} index */
function lineOf(source, index) {
  return source.slice(0, index).split('\n').length
}

/** 相对项目根的 posix 路径，报错信息里统一这个形状。 */
function relOf(/** @type {string} */ file) {
  return path.relative(root, file).replace(/\\/g, '/')
}

for (const hook of HOOKS) {
  test(`${hook} 不得在多个位置各挂一份相同实现`, () => {
    /** @type {Map<string, Array<{ file: string, line: number, body: string }>>} */
    const byFingerprint = new Map()

    for (const file of walkJs(srcDir)) {
      const source = stripComments(readFileSync(file, 'utf8'))
      const re = new RegExp(`\\b${hook}\\s*\\(`, 'g')
      let match
      while ((match = re.exec(source))) {
        const body = readCall(source, match.index + match[0].length - 1)
        // 不设最小长度：阈值以下的重复一样是重复。实测 src 全量 313 个 hook
        // 在 MIN=0 下零误报，短回调也参与判定。
        if (!body) continue
        const key = fingerprint(body)
        if (!byFingerprint.has(key)) byFingerprint.set(key, [])
        byFingerprint.get(key)?.push({
          file: relOf(file),
          line: lineOf(source, match.index),
          body,
        })
      }
    }

    const problems = []
    for (const [key, hits] of byFingerprint) {
      if (hits.length < 2) continue
      const files = [...new Set(hits.map((h) => h.file))]
      const allowed = ALLOWED.some(
        (rule) =>
          rule.hook === hook &&
          rule.files.length === files.length &&
          rule.files.every((f) => files.includes(f)),
      )
      if (allowed) continue
      const where = hits.map((h) => `${h.file}:${h.line}`).join(' 与 ')
      const preview = hits[0].body.replace(/\s+/g, ' ').trim().slice(0, 120)
      problems.push(`${where}\n    重复片段: ${preview}…\n    指纹: ${key.slice(0, 16)}…`)
    }

    assert.deepEqual(
      problems,
      [],
      `发现重复的 ${hook}：同一段实现被挂了两份。\n` +
        '重构搬走 hook 时请删掉旧副本；确实需要两份时登记到本文件 ALLOWED 并写明原因。\n\n' +
        problems.join('\n\n'),
    )
  })
}

test('useState 声明的值必须被读取、setter 必须被使用', () => {
  /*
   * 「同名 useState 重复声明」不需要检查：同一作用域内重复 `const [x, setX]`
   * 是 SyntaxError，编译期就过不去。真正会漏的是搬走消费者后留下的死 state：
   * 声明还在、依赖数组还挂着，但没人读也没人写。语法合法，行为上是纯负担。
   */
  const problems = []
  for (const file of walkJs(srcDir)) {
    const source = stripComments(readFileSync(file, 'utf8'))
    const re =
      /(?:const|let|var)\s*\[\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)\s*\]\s*=\s*useState\s*[(<]/g
    let match
    while ((match = re.exec(source))) {
      const [, valueName, setterName] = match
      const line = lineOf(source, match.index)
      // 把这一处声明本身剔掉再数引用，否则声明里的名字会被算成一次使用。
      const rest = source.slice(0, match.index) + source.slice(match.index + match[0].length)
      for (const [kind, name] of [
        ['state 值', valueName],
        ['setter', setterName],
      ]) {
        const uses = (rest.match(new RegExp(`\\b${name}\\b`, 'g')) || []).length
        if (uses === 0) problems.push(`${relOf(file)}:${line}  ${kind} ${name} 声明后零引用`)
      }
    }
  }

  assert.deepEqual(problems, [], '以下 state 声明后从未被使用，是重构后留下的残留：\n' + problems.join('\n'))
})

test('useRef 声明必须真的被用到（本文件或下游文件）', () => {
  /*
   * useRef 的「死代码」判定比 useState 窄得多，因为 ref 的正常用法就是
   * 「声明后交给别人用」：
   *   - `ref={hostRef}` 把整个 ref 对象交给 React，本文件不再出现 `.current`
   *   - `return { reqRef }` 打包给下游 hook，判据只看本文件就会误报
   * 实测 src 全量 192 个 useRef 里有 36 个「本文件从不读 .current」，
   * 全部合法（useAppRefs 集中声明后整包导出、useDiscoverReqLocks 同理）。
   *
   * 所以只查一种情况：这个 ref 名在「本文件其余位置」和「其他所有文件」里
   * 都不再出现。那时它连透传都没有，是彻底没人用的残留。
   */
  const files = walkJs(srcDir)
  // 先把每个文件剥好注释的源码缓存起来，避免 O(n²) 重复读盘。
  /** @type {Map<string, string>} */
  const sources = new Map()
  for (const file of files) sources.set(file, stripComments(readFileSync(file, 'utf8')))

  const problems = []
  for (const file of files) {
    const source = sources.get(file) ?? ''
    const rel = relOf(file)
    const re = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*useRef\s*(?:<[^>]*>)?\s*\(/g
    let match
    while ((match = re.exec(source))) {
      const name = match[1]
      const line = lineOf(source, match.index)
      // 剔掉声明这一处，再数本文件内的其余引用。
      const rest = source.slice(0, match.index) + source.slice(match.index + match[0].length)
      const localUses = (rest.match(new RegExp(`\\b${name}\\b`, 'g')) || []).length
      if (localUses > 0) continue
      // 本文件零引用；再看别的文件有没有 CTRL 这个 ref 名（透传给下游算使用）。
      const nameRe = new RegExp(`\\b${name}\\b`)
      let usedElsewhere = false
      for (const [other, otherSource] of sources) {
        if (other === file) continue
        if (nameRe.test(otherSource)) {
          usedElsewhere = true
          break
        }
      }
      if (!usedElsewhere) {
        problems.push(`${rel}:${line}  ref ${name} 声明后全项目零引用`)
      }
    }
  }

  assert.deepEqual(
    problems,
    [],
    '以下 ref 声明后在所在文件和下游文件里都没再出现，是重构后留下的残留：\n' + problems.join('\n'),
  )
})

test('输出设备切换（setSinkId）只有一个实现点', () => {
  /*
   * 上三条是通用查重，这条锁定具体契约：setSinkId 是「切音频元素后要重放」的
   * 一次性副作用，唯一实现在 hooks/usePlayerDomain.js。多一处就会重复调用。
   * lib/crossfade.js 里的是 ghost 元素自身的 sink 跟随，不是同一件事。
   */
  const EXPECTED = 'src/hooks/usePlayerDomain.js'
  const offenders = []

  for (const file of walkJs(srcDir)) {
    const rel = relOf(file)
    if (rel === EXPECTED) continue
    if (rel === 'src/lib/crossfade.js') continue // ghost 元素跟随 source 的 sink
    if (rel === 'src/hooks/useAppRefs.js') continue // 只声明可选方法类型，不调用
    const source = stripComments(readFileSync(file, 'utf8'))
    source.split('\n').forEach((line, i) => {
      if (/\bsetSinkId\b/.test(line)) offenders.push(`${rel}:${i + 1}  ${line.trim()}`)
    })
  }

  assert.deepEqual(
    offenders,
    [],
    `setSinkId 的实现点应只有 ${EXPECTED}。以下位置也引用了它，请确认不是又挂了一份：\n` +
      offenders.join('\n'),
  )
})
