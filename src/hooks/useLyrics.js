/*
 * 歌词：按当前曲目匹配 QQ / 落雪 / 汽水 / 网易云歌词，支持本地 .lrc 手动加载、
 * 跨平台换源、当前行索引与滚动定位，以及桌面歌词浮窗推送。
 *
 * 关键行为：
 * - 手动歌词优先，切歌时回落到在线匹配；
 * - 前奏段（未到第一行）返回 -1，避免误高亮第一行，并叠加时间轴偏移；
 * - 桌面歌词只在歌词、索引或播放态变化时推送，避免反复序列化整份歌词。
 */
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { ElectronAPI, SOURCE_NAME } from '../lib/trackUtils.js'
import { parseLrc } from '../lib/trackParse.js'
import { getTime, subscribeTime } from '../lib/timeStore.ts'
import { errorText } from '../lib/errorText.js'

/*
 * 当前句的阅读线。歌词框从标题区下方开始，框内约 22% 对应整页约 42–45%，
 * 与 Apple Music 的阅读线一致。上方保留两三句已唱、下方保留更多待唱，
 * 视线每次换行都落在同一条水平线上。
 */
const LYRIC_ANCHOR = 0.22

/** @typedef {import('../types/models').Track} Track */
/** @typedef {{ text: string, start: number, dur: number }} LyricChar */
/** @typedef {{ time: number, end?: number, text: string, trans?: string, chars?: LyricChar[] }} LyricLine */
/** @typedef {{ key: string, lines: LyricLine[], label?: string }} LyricOverride */
/** @typedef {Track & { __source: 'qq' | 'netease' | 'lx', __trackKey?: string }} LyricCandidate */

// 网易云 yrc：每行「[行开始,行时长]」+ 每字「(字开始,字时长,标记)字」。
// 把逐字时间挂到标准 LRC 行上；没有逐字轴时保留整行 LRC。
/** @param {string} yrc @returns {LyricLine[]} */
function parseYrc(yrc) {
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
    const re = /\((\d+),(\d+),(-?\d+)\)([^()]*)/g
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
function yrcKey(text) {
  return String(text || '')
    .replace(/\s+/g, '')
    .replace(/[，。！？、,.!?：:；;（）()“”"']/g, '')
}

/** @param {LyricLine[]} lines @param {string} yrc @param {{ relative?: boolean }} [opts] @returns {LyricLine[]} */
function attachYrc(lines, yrc, opts = {}) {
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
  return lines.findIndex((line, i) => tt >= line.time && (i === lines.length - 1 || tt < lines[i + 1].time))
}

/**
 * @param {{
 *   current: Track | null,
 *   lyricOffset: number,
 *   view: string,
 *   lyricRef: import('react').RefObject<HTMLElement | null>,
 *   desktopLyrics: boolean,
 *   isPlaying: boolean,
 *   showLyricDialog: boolean,
 *   setShowLyricDialog: (value: boolean) => void,
 *   theme: string,
 * }} args
 */
export default function useLyrics({
  current,
  lyricOffset,
  view,
  lyricRef,
  desktopLyrics,
  isPlaying,
  showLyricDialog,
  setShowLyricDialog,
  theme,
}) {
  const [lyrics, setLyrics] = useState(/** @type {LyricLine[]} */ ([]))
  const [lyricOverride, setLyricOverride] = useState(/** @type {LyricOverride | null} */ (null))
  const [lyricSearchKw, setLyricSearchKw] = useState('')
  const [lyricCandidates, setLyricCandidates] = useState(/** @type {LyricCandidate[]} */ ([]))
  const [lyricSearching, setLyricSearching] = useState(false)
  const [lyricMsg, setLyricMsg] = useState('')
  // 换源/自动匹配/本地歌词共用请求代际：任何旧结果回来都不能写新曲状态。
  const lyricTokenRef = useRef(0)
  // 候选搜索有独立的代际：关闭弹窗只该作废候选搜索，不能连正在加载的自动歌词一起取消。
  const lyricDialogTokenRef = useRef(0)
  // apply 的回调是 async，不能读渲染闭包里的 current；用 ref 拿最新曲目。
  const currentRef = useRef(/** @type {Track | null} */ (current))
  useEffect(() => {
    currentRef.current = current
  }, [current])
  // 切歌时候选列表属于旧曲，必须立即作废并清空；否则旧候选可把旧歌歌词套到新曲。
  useEffect(() => {
    lyricDialogTokenRef.current++
    setLyricCandidates([])
    setLyricSearching(false)
  }, [current?.key])
  // 弹窗关闭也应作废正在进行的候选请求，避免关闭后又被旧结果改状态。
  useEffect(() => {
    if (!showLyricDialog) {
      lyricDialogTokenRef.current++
      // 关窗时把在途搜索的 loading 收掉，否则下次打开会一直显示“搜索中…”
      setLyricSearching(false)
    }
  }, [showLyricDialog])

  // ---------- 歌词：QQ / 落雪（腾讯·网易·酷我·酷狗）均提供 ----------
  useEffect(() => {
    const token = ++lyricTokenRef.current
    const targetKey = current?.key
    if (!current) {
      setLyrics([])
      return
    }
    // 手动加载的歌词优先。切到别的曲目时自动回落到在线匹配。
    if (lyricOverride && lyricOverride.key === current.key) {
      setLyrics(lyricOverride.lines)
      return
    }
    // 切歌立即清掉上一首歌词，不能让旧歌词停留在新曲名下。
    setLyrics([])
    let p = null
    if (current.source === 'qq' && current.mid) {
      p = ElectronAPI()?.qqLyric?.(current.mid)
    } else if (current.source === 'lx') {
      // 落雪曲目带 platform + musicInfo，交给主进程按平台取歌词（含酷我/酷狗兜底）
      p = ElectronAPI()?.lxLyric?.({
        platform: current.platform,
        mid: current.mid,
        title: current.title,
        artist: current.artist,
        musicInfo: current.musicInfo,
      })
    } else if (current.source === 'qishui') {
      // 汽水曲目带 mid，主进程取歌词并把逐字时间戳转成标准 LRC
      p = ElectronAPI()?.qishuiLyric?.({ mid: current.mid })
    } else if (current.source === 'netease') {
      // 网易云官方歌词（weapi），带 mid（即歌曲 id）
      p = ElectronAPI()?.neteaseLyric?.(current.mid)
    }
    if (!p) {
      setLyrics([])
      return
    }
    Promise.resolve(p)
      .then(async (res) => {
        if (token !== lyricTokenRef.current || currentRef.current?.key !== targetKey) return
        // 接口失败/无歌词时必须清空上一首的歌词，否则会继续显示旧歌词
        if (!res?.ok || !res.lyric) {
          setLyrics([])
          return
        }
        // 网易云老歌/其他平台没有逐字轴时，借 QQ QRC 的行内字节奏
        // 只借节奏、不采用 QQ 的绝对行首（relative），防止两个平台录音差导致整首偏移。
        let yrc = res.yrc
        let relative = false
        if (!yrc && current?.title) {
          try {
            const q = await ElectronAPI()?.qqQrc?.({
              title: current.title,
              artist: current.artist || '',
              duration: current.duration || 0,
            })
            if (q?.ok && q.yrc) {
              yrc = q.yrc
              relative = true
            }
          } catch (_) {
            /* 借不到就退回整行近似 */
          }
        }
        if (token !== lyricTokenRef.current || currentRef.current?.key !== targetKey) return
        const transMap = new Map(parseLrc(String(res.trans || '')).map((t) => [t.time.toFixed(2), t.text]))
        const raw = parseLrc(String(res.lyric || '')).map((l) => ({
          ...l,
          trans: transMap.get(l.time.toFixed(2)) || '',
        }))
        setLyrics(attachYrc(raw, String(yrc || ''), { relative }))
        // 自动匹配成功后清掉上一次“没有找到/已切换”的旧提示，避免误导。
        setLyricMsg('')
      })
      .catch(() => {
        // 旧请求失败不能清掉新曲已经加载好的歌词
        if (token === lyricTokenRef.current && currentRef.current?.key === targetKey) setLyrics([])
      })
    return () => {
      /* token 代际已覆盖取消，无需额外标记 */
    }
    // mid/platform 也要进依赖——在线曲目先上屏、字段后回填时，key 不变但取歌词参数变了
    // 元数据后补时 title/artist/musicInfo 也要能触发重新匹配。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    current?.key,
    current?.source,
    current?.mid,
    current?.platform,
    current?.title,
    current?.artist,
    current?.musicInfo,
    lyricOverride,
  ])

  // 把歌词接口结果解析成统一行结构（含翻译映射）
  /** @param {{ ok?: boolean, lyric?: unknown, trans?: unknown, yrc?: unknown } | null | undefined} res @returns {LyricLine[] | null} */
  const parseLyricResult = (res) => {
    if (!res?.ok || !res.lyric) return null
    const transMap = new Map(parseLrc(String(res.trans || '')).map((t) => [t.time.toFixed(2), t.text]))
    const raw = parseLrc(String(res.lyric)).map((l) => ({
      ...l,
      trans: transMap.get(l.time.toFixed(2)) || '',
    }))
    const lines = attachYrc(raw, typeof res.yrc === 'string' ? res.yrc : '')
    return lines.length ? lines : null
  }

  // 加载本地 .lrc 文件，作为当前曲目的手动歌词
  /** @type {() => Promise<void>} */
  const loadLocalLyric = async () => {
    const api = ElectronAPI()
    if (!api?.openLyricFile) {
      setLyricMsg('请在桌面应用中使用本地歌词')
      return
    }
    const target = currentRef.current
    if (!target) {
      setLyricMsg('请先播放一首歌曲')
      return
    }
    const targetKey = target.key
    const token = ++lyricTokenRef.current
    // 本地歌词也是“当前曲目”的一次手动选择，作废在途候选搜索。
    lyricDialogTokenRef.current++
    setLyricSearching(false)
    setLyricMsg('')
    try {
      const res = await api.openLyricFile()
      if (token !== lyricTokenRef.current || currentRef.current?.key !== targetKey) return
      if (!res?.ok) {
        if (!res?.canceled) setLyricMsg(res?.msg || '读取失败')
        return
      }
      const lines = parseLrc(String(res.content || ''))
      if (!lines.length) {
        setLyricMsg('歌词文件里没有可识别的时间轴')
        return
      }
      setLyricOverride({ key: targetKey, lines, label: res.name })
      setLyricMsg(`已加载本地歌词：${res.name}`)
    } catch (e) {
      if (token === lyricTokenRef.current) setLyricMsg('本地歌词读取失败：' + errorText(e))
    }
  }

  // 按当前曲名搜索候选歌词（各平台），供手动换源
  /** @type {() => Promise<void>} */
  const searchLyricCandidates = async () => {
    const api = ElectronAPI()
    const target = currentRef.current
    const kw = (lyricSearchKw.trim() || (target ? `${target.title} ${target.artist || ''}` : '')).trim()
    if (!kw) {
      setLyricMsg('请输入歌名或歌手')
      return
    }
    if (!api) {
      setLyricMsg('请在桌面应用中使用')
      return
    }
    const token = ++lyricDialogTokenRef.current
    setLyricSearching(true)
    setLyricMsg('')
    setLyricCandidates([])
    // safe 接收的是函数而不是已求值的 Promise：实参位置的同步 throw 会逃逸出
    // safe，导致 setLyricSearching(false) 永远执行不到。
    /** @template T @param {() => T} fn @returns {Promise<Awaited<T> | null>} */
    const safe = async (fn) => {
      try {
        return await fn()
      } catch (_) {
        return null
      }
    }
    try {
      const [qq, ne, lx] = await Promise.all([
        safe(() => api.qqSearch?.(kw, 1, 10)),
        safe(() => api.neteaseSearch?.(kw, 10)),
        safe(() => api.lxSearch?.(kw, '', 10)),
      ])
      // 期间又点搜索/切歌/关弹窗：旧结果直接丢弃，不能覆盖新请求或重新打开
      if (token !== lyricDialogTokenRef.current) return
      const trackKey = target?.key
      const qqList = Array.isArray(qq?.list) ? qq.list : []
      const neList = Array.isArray(ne?.list) ? ne.list : []
      const lxList = Array.isArray(lx?.list) ? lx.list : []
      /** @type {LyricCandidate[]} */
      const list = []
      // 候选必须记住它属于哪首歌；应用时不能只信 currentRef 的“现在”。
      ;(qq?.ok ? qqList : [])
        .slice(0, 6)
        .forEach((/** @type {Track} */ x) => list.push({ ...x, __source: 'qq', __trackKey: trackKey }))
      ;(ne?.ok ? neList : [])
        .slice(0, 6)
        .forEach((/** @type {Track} */ x) => list.push({ ...x, __source: 'netease', __trackKey: trackKey }))
      ;(lx?.ok ? lxList : [])
        .slice(0, 8)
        .forEach((/** @type {Track} */ x) => list.push({ ...x, __source: 'lx', __trackKey: trackKey }))
      setLyricCandidates(list)
      if (!list.length) setLyricMsg('没有找到匹配的歌曲，可尝试加载本地 .lrc')
    } finally {
      if (token === lyricDialogTokenRef.current) setLyricSearching(false)
    }
  }

  // 选中候选后按来源拉歌词并应用为手动歌词
  /** @type {(cand: LyricCandidate) => Promise<void>} */
  const applyLyricCandidate = async (cand) => {
    const api = ElectronAPI()
    const target = currentRef.current
    if (!target) return
    // 候选对象必须属于当前曲目；切歌后点旧候选不能再把旧歌歌词套到新曲。
    if (cand?.__trackKey && cand.__trackKey !== target.key) {
      setLyricMsg('当前曲目已切换，请重新搜索歌词')
      setLyricCandidates([])
      return
    }
    const tk = ++lyricTokenRef.current
    // 选候选后，正在跑的候选搜索也应作废，避免它晚回来覆盖“正在获取歌词…”提示。
    lyricDialogTokenRef.current++
    // 搜索请求已被作废，它的 finally 因 token 不匹配不会再复位；
    // 这里必须自己收掉 loading，否则弹层会永久停在“搜索中”。
    setLyricSearching(false)
    const targetKey = target.key
    let p = null
    if (cand.__source === 'qq' && cand.mid) p = api?.qqLyric?.(cand.mid)
    else if (cand.__source === 'netease' && cand.mid) p = api?.neteaseLyric?.(cand.mid)
    else if (cand.__source === 'lx')
      p = api?.lxLyric?.({
        platform: cand.platform,
        mid: cand.mid,
        title: cand.title,
        artist: cand.artist,
        musicInfo: cand.musicInfo,
      })
    if (!p) {
      // 这里已经递增了两个 token；必须同时收掉 loading，否则弹层一直显示“搜索中”。
      setLyricSearching(false)
      setLyricCandidates([])
      setLyricMsg('该来源暂无歌词接口')
      return
    }
    setLyricMsg('正在获取歌词…')
    try {
      const res = await p
      // 过期请求：期间又点了别的候选，或已经切到别的曲目 —— 不许改状态、不许关弹窗
      if (tk !== lyricTokenRef.current || currentRef.current?.key !== targetKey) return
      const lines = parseLyricResult(res)
      if (!lines) {
        setLyricMsg('这首歌暂无歌词')
        return
      }
      setLyricOverride({
        key: targetKey,
        lines,
        label: `${cand.title}（${/** @type {Record<string, string>} */ (SOURCE_NAME)[cand.__source] || cand.__source}）`,
      })
      setLyricMsg('歌词已切换')
      setShowLyricDialog(false)
    } catch (_) {
      if (tk !== lyricTokenRef.current) return
      // 旧歌词不会被清掉；明确告诉用户当前看到的仍是上一版，避免误以为已切换。
      setLyricMsg(lyricOverride?.key === targetKey ? '歌词获取失败，仍在显示上一版歌词' : '歌词获取失败')
    }
  }

  // 恢复当前曲目的自动歌词匹配
  const resetLyricOverride = () => {
    // 作废正在飞行的候选/本地读取，避免重置后又被旧结果覆盖
    lyricTokenRef.current++
    lyricDialogTokenRef.current++
    setLyricSearching(false)
    setLyricCandidates([])
    setLyricOverride(null)
    setLyricMsg('已恢复自动匹配歌词')
  }

  // 前奏段（当前时间未到第一行）返回 -1，避免误高亮第一行，并叠加时间轴偏移。
  /*
   * 时间从 lib/timeStore.js 订阅，不再经由 App 的 state 传递。
   * 关键是索引未变时不 setState；否则 4 Hz 的 setState 仍会让 App 重渲染。
   * now 相同时 React 会 bail out，只有换行那一刻才真正提交一次。
   */
  const [currentLyricIndex, setCurrentLyricIndex] = useState(-1)
  useEffect(() => {
    setCurrentLyricIndex(findLyricIndex(lyrics, getTime(), lyricOffset))
    return subscribeTime((t) => {
      const i = findLyricIndex(lyrics, t, lyricOffset)
      setCurrentLyricIndex((prev) => (prev === i ? prev : i))
    })
  }, [lyrics, lyricOffset])

  useLayoutEffect(() => {
    if (!current || view !== 'stage' || !lyricRef.current) return
    const box = lyricRef.current
    // 末尾留白 = 可视高度 × (1 - 阅读线) − 最后一行半高。
    // 这样滚到最后一句时，scrollTop 仍能把这一行推到 22% 的阅读线
    // 只补“能看见”的 100px 不够，最后一句会停在下方，像没滚动一样。
    const syncTail = () => {
      const lines = box.querySelectorAll('.lyric-line')
      const last = /** @type {HTMLElement | undefined} */ (lines[lines.length - 1])
      if (last) {
        const tail = Math.max(0, box.clientHeight * (1 - LYRIC_ANCHOR) - last.offsetHeight / 2)
        box.style.setProperty('--lyric-tail', `${tail.toFixed(2)}px`)
      } else {
        box.style.removeProperty('--lyric-tail')
      }
    }
    syncTail()
    // ResizeObserver 只在歌词/窗口结构变化时重建，不随每句高亮重建。
    const ro = new ResizeObserver(syncTail)
    ro.observe(box)
    return () => ro.disconnect()
  }, [view, current, lyrics, lyricRef])

  useLayoutEffect(() => {
    if (!current || view !== 'stage' || !lyricRef.current || currentLyricIndex < 0) return
    const box = lyricRef.current
    // 按显式 data 属性取行，不假设容器 children 与 lyrics 数组一一对应。
    const el = /** @type {HTMLElement | null} */ (
      box.querySelector(`[data-lyric-index="${currentLyricIndex}"]`)
    )
    if (!el) return
    // 当前句落在歌词框上部的固定阅读线，而不是正中
    // 上方留两三句已唱作上下文，下方留更多待唱，不用每次都把视线拉回中心。
    const target = Math.max(0, el.offsetTop - box.clientHeight * LYRIC_ANCHOR + el.clientHeight / 2)
    // 离屏/低帧窗口里 smooth 动画可能不推进，直接设 scrollTop 保证当前行始终可见
    box.scrollTop = target
  }, [currentLyricIndex, view, current, lyricRef])

  // 桌面歌词浮窗：只在歌词/索引/播放态变化时推送。
  // 浮窗不显示整条进度条，currentTime 每 250ms 变化不触发整份歌词 IPC，逐行填色走单独的轻量 progress 包，避免把 lines 数组反复序列化。
  useEffect(() => {
    if (!desktopLyrics) return
    ElectronAPI()?.desktopLyricsUpdate?.({
      lines: lyrics.map((l) => ({
        text: l.text,
        trans: l.trans || '',
        time: l.time,
        end: l.end || null,
        chars: l.chars || null,
      })),
      index: currentLyricIndex,
      // 新行首次上屏时也带一个绝对歌词时间，逐字填色不用等到下一个 4 Hz 进度包
      time: getTime() + lyricOffset,
      // chars 的 start 是原始音频时间；桌面端用 time 做钟摆时要先剔掉这个偏移
      offset: lyricOffset,
      title: current?.title || '尚未播放',
      artist: current?.artist || '选择一首音乐开始',
      playing: isPlaying,
      // 浮窗是独立 HTML，读不到应用里的 data-theme，靠这里带过去
      theme: theme === 'dark' ? 'dark' : 'light',
    })
  }, [desktopLyrics, lyrics, currentLyricIndex, current, isPlaying, theme, lyricOffset])

  // 逐行卡拉 OK 进度：只发 { index, progress }，4 Hz，不触发 React setState。
  useEffect(() => {
    if (!desktopLyrics) return
    const api = ElectronAPI()
    return subscribeTime((t) => {
      const i = currentLyricIndex
      if (i < 0 || !lyrics[i]) {
        api?.desktopLyricsProgress?.({ index: i, progress: 0, time: t + lyricOffset })
        return
      }
      const start = lyrics[i].time
      const next = i + 1 < lyrics.length ? lyrics[i + 1].time : 0
      const end = lyrics[i].end || next || start + 4
      const span = Math.max(0.2, end - start)
      const p = Math.max(0, Math.min(1, (t + lyricOffset - start) / span))
      api?.desktopLyricsProgress?.({ index: i, progress: p, time: t + lyricOffset })
    })
  }, [desktopLyrics, lyrics, currentLyricIndex, lyricOffset])

  return {
    lyrics,
    lyricOverride,
    lyricMsg,
    lyricSearching,
    lyricCandidates,
    lyricSearchKw,
    setLyricMsg,
    setLyricSearchKw,
    setLyricCandidates,
    loadLocalLyric,
    searchLyricCandidates,
    applyLyricCandidate,
    resetLyricOverride,
    currentLyricIndex,
  }
}

export { attachYrc, parseYrc, yrcKey }
