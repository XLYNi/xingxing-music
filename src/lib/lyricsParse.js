/*
 * 歌词解析：LRC / 网易云 YRC 逐字轴 / 当前句定位
 *
 * 纯函数，不依赖 React。YRC 每行「[行开始,行时长]」+ 每字「(字开始,字时长,标记)字」，
 * 逐字时间挂到标准 LRC 行上；没有逐字轴时保留整行 LRC。
 */
/** @typedef {import('../types/models').Track} Track */
import { parseLrc } from './trackParse.js'
/** @typedef {{ text: string, start: number, dur: number }} LyricChar */
/** @typedef {{ time: number, end?: number, text: string, trans?: string, chars?: LyricChar[] }} LyricLine */
/** @typedef {{ key: string, lines: LyricLine[], label?: string }} LyricOverride */

/*
 * 当前句的阅读线。歌词框从标题区下方开始，框内约 22% 对应整页约 42–45%，
 * 与 Apple Music 的阅读线一致。上方保留两三句已唱、下方保留更多待唱，
 * 视线每次换行都落在同一条水平线上。
 */
export const LYRIC_ANCHOR = 0.22
// 网易云 yrc：每行「[行开始,行时长]」+ 每字「(字开始,字时长,标记)字」。
// 把逐字时间挂到标准 LRC 行上；没有逐字轴时保留整行 LRC。
/** @param {string} yrc @returns {LyricLine[]} */
export function parseYrc(yrc) {
  /** @type {LyricLine[]} */
  const out = []
  for (const raw of String(yrc || '').split(/\r?\n/)) {
    const head = raw.match(/^\[(\d+),(\d+)\](.*)$/)
    if (!head) continue
    const time = Number(head[1]) / 1000
    const dur = Number(head[2]) / 1000
    if (!Number.isFinite(time) || time < 0 || !Number.isFinite(dur) || dur < 0) continue
    const end = time + dur
    /** @type {LyricChar[]} */
    const chars = []
    // 字符文本惰性匹配到下一个逐字轴之前：歌词自身带 "(" 时不会把后面几个字一起吃掉。
    const re = /\((\d+),(\d+),(-?\d+)\)(.*?)(?=\(\d+,\d+,-?\d+\)|$)/g
    let m
    while ((m = re.exec(head[3]))) {
      const start = Number(m[1]) / 1000
      const dur = Number(m[2]) / 1000
      const text = m[4]
      if (!Number.isFinite(start) || start < 0 || !Number.isFinite(dur) || dur < 0 || !text) continue
      chars.push({ text, start, dur })
    }
    const text = chars
      .map((c) => c.text)
      .join('')
      .trim()
    // 统一字符时间基准：QRC/YRC 正常给的是绝对音频时间；少数转码工具会写成
    // 行内相对时间（首字 0）。首字明显早于行起点时按相对时间补齐，内部只保留
    // 一种“绝对时间”解释，后续 relative 映射才不会整行偏移。
    if (chars.length && chars[0].start < time - 0.25) {
      for (const c of chars) c.start += time
    }
    if (text) out.push({ time, end, text, chars })
  }
  return out
}

/** @param {string} text @returns {string} */
export function yrcKey(text) {
  return String(text || '')
    .replace(/\s+/g, '')
    .replace(/[，。！？、,.!?：:；;（）()“”"']/g, '')
}

/** @param {LyricLine[]} lines @param {string} yrc @param {{ relative?: boolean }} [opts] @returns {LyricLine[]} */
export function attachYrc(lines, yrc, opts = {}) {
  if (!lines?.length || !yrc) return lines
  const timed = parseYrc(yrc)
  if (!timed.length) return lines
  // 跨平台借来的逐字轴（例如网易云老歌借 QQ QRC）不能直接用绝对时间：两个平台的录音/行首可能差半秒到几秒。relative 模式保留当前 LRC 的行首，只借用 QRC 行内的字间节奏，
  // 避免整首歌被拽到另一个平台的时间轴。
  const relative = !!opts.relative
  /**
   * @param {LyricLine} line
   * @param {LyricLine} startLine
   * @param {LyricLine} endLine
   * @param {LyricChar[]} chars
   * @returns {LyricLine}
   */
  const timing = (line, startLine, endLine, chars) => {
    if (!relative) return { ...line, time: startLine.time, end: endLine.end, chars }
    const shift = Number(line.time) - Number(startLine.time)
    const mapped = chars.map((c) => ({ ...c, start: Math.max(Number(line.time), c.start + shift) }))
    // 同一行逐字时间必须单调，否则卡拉 OK 填色会来回跳。
    for (let i = 1; i < mapped.length; i++) {
      if (mapped[i].start < mapped[i - 1].start) mapped[i].start = mapped[i - 1].start
    }
    return {
      ...line,
      time: line.time,
      end: Number(line.time) + (Number(endLine.end) - Number(startLine.time)),
      chars: mapped,
    }
  }
  const byTime = new Map(timed.map((l) => [l.time.toFixed(2), l]))
  // 每行文本只归一化一次，顺序对齐与兜底精确匹配都复用。
  const timedKeys = timed.map((l) => yrcKey(l.text))
  let cursor = 0
  const out = lines.map((line) => {
    const target = yrcKey(line.text)
    if (!target) return line
    // LRC 的标记时间和 yrc 的起唱时间来自两条不同时间轴，同一行可能差 1–3 秒
    // 所以先按“歌词顺序 + 文字”对齐，再把起始时间改用 yrc 的真实起唱点。
    let start = -1
    for (let j = cursor; j < timed.length; j++) {
      const key = timedKeys[j]
      if (key && target.startsWith(key)) {
        start = j
        break
      }
    }
    if (start >= 0) {
      /** @type {LyricChar[]} */
      let chars = []
      let acc = ''
      for (let j = start; j < timed.length; j++) {
        chars = chars.concat(timed[j].chars || [])
        acc = yrcKey(chars.map((c) => c.text).join(''))
        if (acc === target) {
          cursor = j + 1
          return timing(line, timed[start], timed[j], chars)
        }
        // LRC 把连续几句并成一行时继续拼；一旦拼过头就说明不是这一行
        if (!target.startsWith(acc)) break
      }
    }
    // 文字顺序对不上时，只接受时间接近的精确行，避免把副歌里同名的下一段字贴到这一行
    const exactTime = byTime.get(Number(line.time).toFixed(2))
    const exact = exactTime && yrcKey(exactTime.text) === target ? exactTime : null
    if (exact) return timing(line, exact, exact, exact.chars || [])
    // 不用 filter + sort 为每一行重建数组；单次扫描取时间最近者。
    let near = null
    let nearDiff = Infinity
    for (let j = 0; j < timed.length; j++) {
      if (timedKeys[j] !== target) continue
      const diff = Math.abs(timed[j].time - line.time)
      if (diff < 4 && diff < nearDiff) {
        near = timed[j]
        nearDiff = diff
      }
    }
    if (near) return timing(line, near, near, near.chars || [])
    return line
  })
  // 借来的 yrc 行时间可能跳跃或倒退；对外输出必须保持单调递增，否则高亮会错行。
  let floor = -Infinity
  return out.map((line) => {
    const time = Number(line.time)
    if (!Number.isFinite(time)) return line
    if (time < floor) return { ...line, time: floor }
    floor = time
    return line
  })
}

/* 当前时间落在哪一句：前奏返回 -1，最后一句一直保持到下一首。抽成纯函数便于单测。 */
/** @param {LyricLine[]} lines @param {number} time @param {number} [offset] @returns {number} */
export function findLyricIndex(lines, time, offset = 0) {
  if (!Array.isArray(lines) || !lines.length) return -1
  const offsetSec = Number(offset)
  const tt = Number(time) + (Number.isFinite(offsetSec) ? offsetSec : 0)
  if (!Number.isFinite(tt)) return -1
  // 时间轴由 parseLrc 排序、attachYrc 单调化，这里可以二分：
  // 找最后一个 time <= tt 的行，等价于原来的 findIndex 判定。
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (Number(lines[mid]?.time) <= tt) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

/* 把歌词接口结果解析成统一行结构（含翻译映射）。 */
/** @param {{ ok?: boolean, lyric?: unknown, trans?: unknown, yrc?: unknown } | null | undefined} res @returns {LyricLine[] | null} */
export function parseLyricResult(res) {
  if (!res?.ok || !res.lyric) return null
  const transMap = new Map(parseLrc(String(res.trans || '')).map((t) => [t.time.toFixed(2), t.text]))
  const raw = parseLrc(String(res.lyric)).map((l) => ({
    ...l,
    trans: transMap.get(l.time.toFixed(2)) || '',
  }))
  const lines = attachYrc(raw, typeof res.yrc === 'string' ? res.yrc : '')
  return lines.length ? lines : null
}
