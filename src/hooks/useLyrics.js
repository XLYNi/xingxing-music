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
import {
  LYRIC_ANCHOR,
  attachYrc,
  findLyricIndex,
  parseLyricResult,
  parseYrc,
  yrcKey,
} from '../lib/lyricsParse.js'
import useDesktopLyricsPush from './useDesktopLyricsPush.js'
import { getTime, subscribeTime } from '../lib/timeStore.ts'
import { errorText } from '../lib/errorText.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {{ text: string, start: number, dur: number }} LyricChar */
/** @typedef {{ time: number, end?: number, text: string, trans?: string, chars?: LyricChar[] }} LyricLine */
/** @typedef {{ key: string, lines: LyricLine[], label?: string }} LyricOverride */
/** @typedef {Track & { __source: 'qq' | 'netease' | 'lx', __trackKey?: string }} LyricCandidate */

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

  // 自动匹配只依赖曲目的可序列化字段：在线曲目先上屏、元数据后回填时，
  // key 可能不变，但标题/歌手/mid/musicInfo 变了也要重新取歌词。
  const currentKey = current?.key
  const currentSource = current?.source
  const currentMid = current?.mid
  const currentPlatform = current?.platform
  const currentTitle = current?.title
  const currentArtist = current?.artist
  const currentMusicInfo = current?.musicInfo
  const currentDuration = current?.duration

  // ---------- 歌词：QQ / 落雪（腾讯·网易·酷我·酷狗）均提供 ----------
  useEffect(() => {
    const token = ++lyricTokenRef.current
    const targetKey = currentKey
    if (!currentKey) {
      setLyrics([])
      return
    }
    // 手动加载的歌词优先。切到别的曲目时自动回落到在线匹配。
    if (lyricOverride && lyricOverride.key === currentKey) {
      setLyrics(lyricOverride.lines)
      return
    }
    // 切歌立即清掉上一首歌词，不能让旧歌词停留在新曲名下。
    setLyrics([])
    let p = null
    if (currentSource === 'qq' && currentMid) {
      p = ElectronAPI()?.qqLyric?.(currentMid)
    } else if (currentSource === 'lx') {
      // 落雪曲目带 platform + musicInfo，交给主进程按平台取歌词（含酷我/酷狗兜底）
      p = ElectronAPI()?.lxLyric?.({
        platform: currentPlatform,
        mid: currentMid,
        title: currentTitle,
        artist: currentArtist,
        musicInfo: currentMusicInfo,
      })
    } else if (currentSource === 'qishui') {
      // 汽水曲目带 mid，主进程取歌词并把逐字时间戳转成标准 LRC
      p = ElectronAPI()?.qishuiLyric?.({ mid: currentMid })
    } else if (currentSource === 'netease') {
      // 网易云官方歌词（weapi），带 mid（即歌曲 id）
      p = ElectronAPI()?.neteaseLyric?.(currentMid)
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
        if (!yrc && currentTitle) {
          try {
            const q = await ElectronAPI()?.qqQrc?.({
              title: currentTitle,
              artist: currentArtist || '',
              duration: currentDuration || 0,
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
  }, [
    currentKey,
    currentSource,
    currentMid,
    currentPlatform,
    currentTitle,
    currentArtist,
    currentMusicInfo,
    currentDuration,
    lyricOverride,
    setLyrics,
    setLyricMsg,
  ])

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
  // 桌面歌词浮窗的整份歌词推送与逐字进度包见 useDesktopLyricsPush
  useDesktopLyricsPush({ desktopLyrics, lyrics, currentLyricIndex, current, isPlaying, theme, lyricOffset })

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

export { attachYrc, findLyricIndex, parseYrc, yrcKey }
