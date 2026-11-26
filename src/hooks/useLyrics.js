/* 歌词：按当前曲目自动匹配（QQ / 落雪 / 汽水 / 网易云）、本地 .lrc 手动加载、
   跨平台换源、当前行索引与滚动定位、桌面歌词浮窗推送。
   拆分第 12 步，从 App.jsx 镜像搬迁——逻辑一字未改。

   保留的关键行为：
   - P2-13 手动歌词优先，切歌时自动回落到在线匹配；
   - P1-02 前奏段（还没到第一行）返回 -1，不误高亮第一行；U14 叠加时间轴偏移；
   - P2-03 桌面歌词只在歌词/索引/播放态变化时推送，避免整份歌词反复序列化。 */
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { ElectronAPI, SOURCE_NAME } from '../lib/trackUtils.js'
import { parseLrc } from '../lib/trackParse.js'
import { getTime, subscribeTime } from '../lib/timeStore.js'

export default function useLyrics({
  current, lyricOffset, view, lyricRef, desktopLyrics, isPlaying, setShowLyricDialog, theme,
}) {
  const [lyrics, setLyrics] = useState([])
  const [lyricOverride, setLyricOverride] = useState(null)
  const [lyricSearchKw, setLyricSearchKw] = useState('')
  const [lyricCandidates, setLyricCandidates] = useState([])
  const [lyricSearching, setLyricSearching] = useState(false)
  const [lyricMsg, setLyricMsg] = useState('')
  // 换源请求的令牌：旧请求回来时不得关弹窗、不得谎报"歌词已切换"
  const lyricTokenRef = useRef(0)

  // ---------- 歌词：QQ / 落雪（腾讯·网易·酷我·酷狗）均提供 ----------
  useEffect(() => {
    if (!current) { setLyrics([]); return }
    // P2-13：手动加载的歌词优先。切到别的曲目时自动回落到在线匹配。
    if (lyricOverride && lyricOverride.key === current.key) {
      setLyrics(lyricOverride.lines)
      return
    }
    let p = null
    if (current.source === 'qq' && current.mid) {
      p = ElectronAPI()?.qqLyric?.(current.mid)
    } else if (current.source === 'lx') {
      // 落雪曲目带 platform + musicInfo，交给主进程按平台取歌词（含酷我/酷狗兜底）
      p = ElectronAPI()?.lxLyric?.({ platform: current.platform, mid: current.mid, title: current.title, artist: current.artist, musicInfo: current.musicInfo })
    } else if (current.source === 'qishui') {
      // 汽水曲目带 mid，主进程取歌词并把逐字时间戳转成标准 LRC
      p = ElectronAPI()?.qishuiLyric?.({ mid: current.mid })
    } else if (current.source === 'netease') {
      // 网易云官方歌词（weapi），带 mid（即歌曲 id）
      p = ElectronAPI()?.neteaseLyric?.(current.mid)
    }
    if (!p) { setLyrics([]); return }
    let cancelled = false
    Promise.resolve(p)
      .then((res) => {
        if (cancelled || !res?.ok || !res.lyric) return
        const transMap = new Map(parseLrc(res.trans).map((t) => [t.time.toFixed(2), t.text]))
        setLyrics(parseLrc(res.lyric).map((l) => ({ ...l, trans: transMap.get(l.time.toFixed(2)) || '' })))
      })
      .catch(() => setLyrics([]))
    return () => { cancelled = true }
  // A4：mid/platform 也要进依赖——在线曲目先上屏、字段后回填时，key 不变但取歌词参数变了
  // 故意不列整个 current：title/artist/musicInfo 回填时不该再打一次取歌词接口，
  // 真正决定"取哪份歌词"的就是下面四个字段。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.key, current?.source, current?.mid, current?.platform, lyricOverride])

  // P2-13：把歌词接口结果解析成统一行结构（含翻译映射）
  const parseLyricResult = (res) => {
    if (!res?.ok || !res.lyric) return null
    const transMap = new Map(parseLrc(res.trans).map((t) => [t.time.toFixed(2), t.text]))
    const lines = parseLrc(res.lyric).map((l) => ({ ...l, trans: transMap.get(l.time.toFixed(2)) || '' }))
    return lines.length ? lines : null
  }

  // P2-13：加载本地 .lrc 文件，作为当前曲目的手动歌词
  const loadLocalLyric = async () => {
    const api = ElectronAPI()
    if (!api?.openLyricFile) { setLyricMsg('请在桌面应用中使用本地歌词'); return }
    if (!current) { setLyricMsg('请先播放一首歌曲'); return }
    const res = await api.openLyricFile()
    if (!res?.ok) { if (!res?.canceled) setLyricMsg(res?.msg || '读取失败'); return }
    const lines = parseLrc(res.content)
    if (!lines.length) { setLyricMsg('歌词文件里没有可识别的时间轴'); return }
    setLyricOverride({ key: current.key, lines, label: res.name })
    setLyricMsg(`已加载本地歌词：${res.name}`)
  }

  // P2-13：按当前曲名搜索候选歌词（各平台），供手动换源
  const searchLyricCandidates = async () => {
    const api = ElectronAPI()
    const kw = (lyricSearchKw.trim() || (current ? `${current.title} ${current.artist || ''}` : '')).trim()
    if (!kw) { setLyricMsg('请输入歌名或歌手'); return }
    if (!api) { setLyricMsg('请在桌面应用中使用'); return }
    setLyricSearching(true); setLyricMsg(''); setLyricCandidates([])
    // safe 收的是"函数"而不是"已求值的 Promise"：实参位置同步 throw 会逃逸出 safe，
    // 让 setLyricSearching(false) 永远走不到（原来就是这么卡的）
    const safe = async (fn) => {
      try { return await fn() } catch (_) { return null }
    }
    try {
      const [qq, ne, lx] = await Promise.all([
        safe(() => api.qqSearch?.(kw, 1, 10)), safe(() => api.neteaseSearch?.(kw, 10)), safe(() => api.lxSearch?.(kw, '', 10)),
      ])
      const list = []
      ;(qq?.ok ? qq.list : []).slice(0, 6).forEach((x) => list.push({ ...x, __source: 'qq' }))
      ;(ne?.ok ? ne.list : []).slice(0, 6).forEach((x) => list.push({ ...x, __source: 'netease' }))
      ;(lx?.ok ? lx.list : []).slice(0, 8).forEach((x) => list.push({ ...x, __source: 'lx' }))
      setLyricCandidates(list)
      if (!list.length) setLyricMsg('没有找到匹配的歌曲，可尝试加载本地 .lrc')
    } finally {
      setLyricSearching(false)
    }
  }

  // P2-13：选中候选后按来源拉歌词并应用为手动歌词
  const applyLyricCandidate = async (cand) => {
    const api = ElectronAPI()
    if (!current) return
    const tk = ++lyricTokenRef.current
    const targetKey = current.key
    let p = null
    if (cand.__source === 'qq' && cand.mid) p = api?.qqLyric?.(cand.mid)
    else if (cand.__source === 'netease' && cand.mid) p = api?.neteaseLyric?.(cand.mid)
    else if (cand.__source === 'lx') p = api?.lxLyric?.({ platform: cand.platform, mid: cand.mid, title: cand.title, artist: cand.artist, musicInfo: cand.musicInfo })
    if (!p) { setLyricMsg('该来源暂无歌词接口'); return }
    setLyricMsg('正在获取歌词…')
    try {
      const res = await p
      // 过期请求：期间又点了别的候选，或已经切到别的曲目 —— 不许改状态、不许关弹窗
      if (tk !== lyricTokenRef.current || current.key !== targetKey) return
      const lines = parseLyricResult(res)
      if (!lines) { setLyricMsg('这首歌暂无歌词'); return }
      setLyricOverride({ key: targetKey, lines, label: `${cand.title}（${SOURCE_NAME[cand.__source] || cand.__source}）` })
      setLyricMsg('歌词已切换')
      setShowLyricDialog(false)
    } catch (_) {
      if (tk !== lyricTokenRef.current) return
      setLyricMsg('歌词获取失败')
    }
  }

  // P2-13：恢复当前曲目的自动歌词匹配
  const resetLyricOverride = () => {
    setLyricOverride(null)
    setLyricMsg('已恢复自动匹配歌词')
  }

  // P1-02：前奏段（当前时间还未到第一行）返回 -1，不再误高亮第一行；U14：叠加时间轴偏移
  /* D1：时间改从 lib/timeStore.js 订阅，不再由 App 当 state 传进来。
     关键点是"索引没变就不 setState"—— 否则 4 Hz 的 setState 照样会让 App 重渲染，
     等于白拆。now 相同值时 React 会 bail out，只有换行那一刻才真的提交一次。 */
  const [currentLyricIndex, setCurrentLyricIndex] = useState(-1)
  useEffect(() => {
    const calc = (t) => {
      if (!lyrics.length) return -1
      const tt = t + lyricOffset
      return lyrics.findIndex((l, i) => tt >= l.time && (i === lyrics.length - 1 || tt < lyrics[i + 1].time))
    }
    setCurrentLyricIndex(calc(getTime()))
    return subscribeTime((t) => {
      const i = calc(t)
      setCurrentLyricIndex((prev) => (prev === i ? prev : i))
    })
  }, [lyrics, lyricOffset])

  useLayoutEffect(() => {
    if (!current || view !== 'stage' || currentLyricIndex < 0 || !lyricRef.current) return
    const box = lyricRef.current
    // 直接按索引取行，不依赖 .active class（effect 可能先于 class 更新，查到旧行或查不到）
    const el = box.children[currentLyricIndex]
    if (!el) return
    const target = Math.max(0, el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2)
    // 离屏/低帧窗口里 smooth 动画可能不推进，直接设 scrollTop 保证当前行始终可见
    box.scrollTop = target
  }, [currentLyricIndex, view, current, lyrics.length, lyricRef])

  // 桌面歌词浮窗：只在歌词/索引/播放态变化时推送（P2-03）。
  // 浮窗不显示进度条，currentTime 每 250ms 变化不触发 IPC，避免整份歌词数组反复序列化。
  useEffect(() => {
    if (!desktopLyrics) return
    ElectronAPI()?.desktopLyricsUpdate?.({
      lines: lyrics.map((l) => ({ text: l.text, trans: l.trans || '' })),
      index: currentLyricIndex,
      title: current?.title || '尚未播放',
      artist: current?.artist || '选择一首音乐开始',
      playing: isPlaying,
      // 浮窗是独立 HTML，读不到应用里的 data-theme，靠这里带过去
      theme: theme === 'dark' ? 'dark' : 'light',
    })
  }, [desktopLyrics, lyrics, currentLyricIndex, current, isPlaying, theme])


  return {
    lyrics, lyricOverride, lyricMsg, lyricSearching, lyricCandidates, lyricSearchKw,
    setLyricMsg, setLyricSearchKw, setLyricCandidates,
    loadLocalLyric, searchLyricCandidates, applyLyricCandidate, resetLyricOverride,
    currentLyricIndex,
  }
}
