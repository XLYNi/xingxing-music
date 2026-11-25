import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react'
import Icon from './ui/Icon.jsx'
import Wall from './ui/Wall.jsx'
import Glass from './ui/Glass.jsx'
import NavLiquid from './ui/NavLiquid.jsx'
import SegLiquid from './ui/SegLiquid.jsx'
import { rebuildGlass } from './ui/glassSurface.js'
import { getWall, setWallVeil, setWallSrc, fileToWallDataUrl, inkFor, setWallInk } from './ui/customWall.js'
import {
  ElectronAPI, shuffleBagRef, PLATFORM, SOURCE_NAME, SOURCE_FILTER_ORDER,
  LX_THEMES, heatRank, baseKey, PLAY_MODES, onImgError,
} from './lib/trackUtils.js'
import { SHUFFLE_LIST_IDS } from './lib/scenes.js'
import { toLocalTrack, toOnlineTrack } from './lib/trackParse.js'
import { FONT_STEPS, FONT_SCALES, DEFAULT_FONT_SCALE } from './lib/prefs.js'
import { publishTime } from './lib/timeStore.js'
import ProgressBar from './components/ProgressBar.jsx'
import LiquidSlider from './ui/LiquidSlider.jsx'
import { createStageField } from './ui/stageFieldGL.js'
import { STAGE } from './ui/stageConstants.js'
import { applyStageFrame, STAGE_DUR } from './ui/liquidStage.js'
import { psGeom, psPouchRoom, PS_DUR } from './ui/psMorph.js'
import { installPsDevHooks } from './ui/psDevHooks.js'
import usePlaybackRestore from './hooks/usePlaybackRestore.js'
import usePlaybackKernel from './hooks/usePlaybackKernel.js'
import useEqualizer from './hooks/useEqualizer.js'
import useSearch from './hooks/useSearch.js'
import useAudioEvents from './hooks/useAudioEvents.js'
import useSystemMedia from './hooks/useSystemMedia.js'
import useLyrics from './hooks/useLyrics.js'
import useModalFocus from './hooks/useModalFocus.js'
import PlaylistPage from './pages/PlaylistPage.jsx'
import DownloadsPage from './pages/DownloadsPage.jsx'
import SearchPage from './pages/SearchPage.jsx'
import SettingsPage from './pages/SettingsPage.jsx'
import LibraryPage from './pages/LibraryPage.jsx'
import QueuePage from './pages/QueuePage.jsx'
import HistoryPage from './pages/HistoryPage.jsx'
import SourcePage from './pages/SourcePage.jsx'
import StagePage from './pages/StagePage.jsx'
import AccountPage from './pages/AccountPage.jsx'
// v2：播放条不再用 WebGL 自绘玻璃（折射的是自编的假背景），改为 CSS 三件套 + SVG 位移图真折射。
export default function App() {
  const audioRef = useRef(null)
  const playTokenRef = useRef(0) // P0-02：切歌令牌，让过期的异步播放结果失效
  const failedTrackRef = useRef(null) // 播放失败时记住目标曲目，供"重试"按钮复用
  const restoredRef = useRef(false)   // 续播恢复未完成前不落盘，避免空状态覆盖已保存的进度
  const restoreSeekRef = useRef(0)    // 恢复出的断点进度，供用户按播放键时从此处续上
  const playlistRef = useRef([])
  const currentIndexRef = useRef(-1)
  // G-01/H-01：切歌"意图索引"——点下一首立即推进，不等异步解析完成，
  // 这样加载期间连续切歌也不会基于旧索引重复算同一首；audio 只是追随这个意图。
  const logicalIndexRef = useRef(-1)
  // 起播缓冲期：让 timeupdate 不把"旧曲目残留进度"写回 UI，避免标题已切、进度乱跳
  const bufferingRef = useRef(false)
  const pollRef = useRef(null)
  const lyricRef = useRef(null)
  const seekingRef = useRef(false)
  const searchInputRef = useRef(null)
  const loginCloseTimerRef = useRef(null) // P1-15：登录成功关窗定时器句柄
  const teardownEqRef = useRef(null)       // N-P1-01：下方 teardownEq 的转发引用，规避 useCallback 依赖 TDZ
  // 当前播放来源列表：从哪个列表点歌，上一首/下一首就在那个列表里切
  const playContextRef = useRef({ list: [], id: '' })
  // 各页面渲染时登记自己的曲目列表，供点击回调按 ctxId 取用
  const contextListsRef = useRef({})

  // U13：播放历史（最近 100 首，localStorage 持久化，重启后不再断片）
  const [history, setHistory] = useState(() => {
    try { return JSON.parse(localStorage.getItem('xx-history') || '[]').slice(0, 100) } catch { return [] }
  })
  const [playlist, setPlaylist] = useState([])
  const [currentIndex, setCurrentIndex] = useState(-1)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false) // H-02：取流/缓冲中提示，避免"点了没反应"
  /* D1：currentTime 不再是 App 的 state（那会让整棵树 4 Hz 重算）。
     现在它是 lib/timeStore.js 里的模块级值，写入口是 publishTime，读它的是
     进度条（ProgressBar，useSyncExternalStore）和歌词（useLyrics 内部订阅）。 */
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.8)
  const [muted, setMuted] = useState(false)
  /* 键盘改音量时给读屏播一句"音量 65%"（滑杆本身有 aria-valuetext，
     但↑↓是全局快捷键，焦点不在滑杆上，读屏拿不到任何反馈） */
  const [volHint, setVolHint] = useState('')
  // 播放模式四态（唯一真相源）：order 顺序播完即停 | loop 列表循环 | single 单曲循环 | shuffle 随机。
  // 旧的 shuffle/repeat 两个布尔同时开时语义含糊，这里统一为单选；下方派生常量保留旧引用兼容。
  const [playMode, setPlayMode] = useState('order')
  const shuffle = playMode === 'shuffle'
  const repeat = playMode === 'single'
  const [playbackRate, setPlaybackRate] = useState(1)      // U15 倍速
  const [sleepMinutes, setSleepMinutes] = useState(0)      // U15 睡眠定时：0=关闭，>0=分钟
  const [sleepLeft, setSleepLeft] = useState(0)            // 剩余秒数（展示用）
  const [showPlayerSettings, setShowPlayerSettings] = useState(false) // 播放设置弹层
  const psClosingRef = useRef(false)
  /* 播放设置弹层不直接 setShowPlayerSettings(false)：先把形状倒放完（PS_DUR.out）
     再真正卸载。所有关闭入口（遮罩 / × / Esc / 打开别的弹层）都走这一个函数。 */
  const closePlayerSettings = () => {
    if (psClosingRef.current) return
    const el = psPopRef.current
    if (!el) { setShowPlayerSettings(false); return }
    psClosingRef.current = true
    cancelAnimationFrame(psRafRef.current)
    /* 入场还没跑完就关（此刻盒子还撑着 920 宽、贴底 12）—— 先把盒子还原再量，
       否则量到的是那块大板，倒放会从一块 920×436 的玻璃板开始。
       keepSide：保留入场的测量值，退场的 psBoxOn 就不必再强制量一次（见 psBoxOff 注释）。 */
    if (psSideRef.current) psBoxOff(el, true)
    el.style.pointerEvents = 'none'          // 倒放期间不收鼠标
    /* 退场前重量一次（面板高度可能随字号变过），把盒子重新撑开再倒放 */
    psGeoRef.current = psMeasure(el)
    psBoxOn(el)
    const g = psGeoRef.current
    if (g.m) psApply(el, psGeom(1, g.m))
    psRun(el, -1, () => {
      psClosingRef.current = false
      /* 卸载前先把面板判成不可见：最后一帧 t=0 虽然已经裁成一条 6px 的小片，
         但从这一帧到 React 真正把它摘掉之间还有一个提交周期。把 visibility
         关掉，中间态无论被绘制几次都不会出现"面板又完整地闪一下"。 */
      el.style.visibility = 'hidden'
      psFinish()                 // 只收口袋与条上的 class，不还原面板样式
      setShowPlayerSettings(false)
    })
  }
  const openPlayerSettings = () => { psClosingRef.current = false; setShowPlayerSettings(true) }
  /* 弹层的入场/退场不再走 CSS 关键帧：跟封面页浮层同一套"贴条沿鼓起 → 收腰出丝 →
     断丝 → 原地长大"的液滴动作，由 psMorph.js 逐帧算 clip-path（见文件头注释）。 */
  const psBtnRef = useRef(null)
  const psPopRef = useRef(null)
  const psBlobRef = useRef(null)
  const psBlobBodyRef = useRef(null)
  const psRimRef = useRef(null)
  const psRimBaseRef = useRef(null)
  /* 登录 / 快捷键 / 换歌词三个条件渲染弹层的焦点容器（见 hooks/useModalFocus.js） */
  const loginRef = useRef(null)
  const shortcutsRef = useRef(null)
  const lyricDialogRef = useRef(null)
  /* 焦点 hook 的调用必须在四个 state 都声明之后（它们分散在 83 / 330 / 547 / 555 行），
     放在这里会撞上 TDZ。详见 showLyricDialog 之后。 */
  const psDropRef = useRef(null)
  const psRafRef = useRef(0)
  const psGeoRef = useRef({ PW: 0, PH: 0, ext: 0, W: 0, m: null })
  const psPadRef = useRef(0)
  const psSideRef = useRef(null)
  /* 动画期间把盒子重新铺成一张"整条播放条宽、一直伸到条沿"的画布：
     - 竖向：面板静止在整页正中（top:50%），所以盒子要改成贴底 12 起算、
       padding-bottom 补上 (面板底距窗底 − 12)，内容位置一动不动；
     - 横向：width 380→920、左右各补 (920−380)/2，内容仍是 380 宽、仍居中 ——
       只有把作画空间撑到条宽，口袋才能落在最右边那颗设置钮的正上方。
     原始值只记一次 —— 反复调用（钉帧 / 重开）不能叠着加，否则盒子会被撑爆。 */
  const psBarRef = useRef(null)
  const psBoxOn = (el) => {
    const cs = getComputedStyle(el)
    if (!psSideRef.current) {
      psPadRef.current = parseFloat(cs.paddingBottom) || 14
      psSideRef.current = {
        w: el.offsetWidth,
        pl: parseFloat(cs.paddingLeft) || 16,
        pr: parseFloat(cs.paddingRight) || 16,
        W: psGeoRef.current.W || el.offsetWidth,
      }
    }
    /* 条那圈 inset 描边让位给 SVG —— 否则口袋脚下会横着一道条自己的边。
       psBoxOff 会把引用清掉（它可能先于下一次 psBoxOn 跑），所以这里补一次兜底查找。 */
    if (!psBarRef.current) psBarRef.current = document.querySelector('.playerbar')
    if (psBarRef.current) psBarRef.current.classList.add('ps-morphing')
    const s = psSideRef.current
    const grow = Math.max(0, (s.W - s.w) / 2)
    el.style.top = 'auto'
    el.style.transform = 'translateX(-50%)'
    el.style.bottom = '12px'
    el.style.paddingBottom = `${psPadRef.current + (psGeoRef.current.ext || 0)}px`
    el.style.width = `${s.W}px`
    el.style.paddingLeft = `${s.pl + grow}px`
    el.style.paddingRight = `${s.pr + grow}px`
  }
  /* keepSide：退场时不要丢测量结果。
     入场结束后 psBoxOff 会把 psSideRef 清空；等到退场再 psBoxOn 时就得重新用
     getComputedStyle/offsetWidth 量一次，这次强制布局会让浏览器把「盒子已经撑到
     920 宽、clipPath 还没写」的中间态提交上去 —— 屏幕上就是整块 920 宽的白板闪
     一下（关闭播放设置时能看到）。退场沿用入场那份原始值，撑开与写 clip 落在同一
     次样式重算里，中间态就不存在。 */
  const psBoxOff = (el, keepSide = false) => {
    el.style.top = ''
    el.style.transform = ''
    el.style.bottom = ''
    el.style.paddingBottom = ''
    el.style.width = ''
    el.style.paddingLeft = ''
    el.style.paddingRight = ''
    el.style.clipPath = ''
    el.style.pointerEvents = ''
    el.style.removeProperty('--ps-fill')
    el.style.removeProperty('--ps-line')
    el.style.removeProperty('--ps-sh')
    if (psBarRef.current) psBarRef.current.classList.remove('ps-morphing')
    if (!keepSide) {
      psBarRef.current = null
      psPadRef.current = 0
      psSideRef.current = null
    }
    const inner = el.querySelector('.ps-inner')
    if (inner) { inner.style.transform = ''; inner.style.filter = ''; inner.style.opacity = '' }
    if (psBlobBodyRef.current) psBlobBodyRef.current.style.clipPath = 'inset(0 100% 100% 0)'
    if (psRimRef.current) psRimRef.current.setAttribute('d', '')
    if (psRimBaseRef.current) {
      psRimBaseRef.current.setAttribute('d', '')
      psRimBaseRef.current.removeAttribute('stroke-dasharray')
    }
    if (psDropRef.current) { psDropRef.current.setAttribute('d', ''); psDropRef.current.style.opacity = '0' }
  }
  /* 退场收尾专用：只收口袋 / 丝 / 条上的 class，**不动面板本身的视觉样式**。
     退场最后一帧（t=0）面板的 clip-path 已经是 inset(0 100% 100% 0)，即整块裁掉、
     什么都看不见；而 psBoxOff 会清掉 clip-path、把 width/top/padding 复位、还原
     .ps-inner 的 opacity —— 等于把一块 380×436 的整面板重新画出来。setState 触发的
     卸载要等下一次提交，两者之间那一帧就是用户看到的"退场结束后跳一下"。
     这里让面板保持不可见形态直到被 React 摘掉，中间态就不存在了。 */
  const psFinish = () => {
    if (psBlobBodyRef.current) psBlobBodyRef.current.style.clipPath = 'inset(0 100% 100% 0)'
    if (psRimRef.current) psRimRef.current.setAttribute('d', '')
    if (psRimBaseRef.current) {
      psRimBaseRef.current.setAttribute('d', '')
      psRimBaseRef.current.removeAttribute('stroke-dasharray')
    }
    if (psDropRef.current) { psDropRef.current.setAttribute('d', ''); psDropRef.current.style.opacity = '0' }
    if (psBarRef.current) psBarRef.current.classList.remove('ps-morphing')
    psBarRef.current = null
    psPadRef.current = 0
    psSideRef.current = null
  }
  const psMeasure = (el) => {
    const H = window.innerHeight
    const bar = document.querySelector('.playerbar')
    psBarRef.current = bar
    const br = bar ? bar.getBoundingClientRect() : { left: 64, top: H - 84, width: 920, height: 76 }
    const R = bar ? (parseFloat(getComputedStyle(bar).borderTopLeftRadius) || 38) : 38
    const pr = el.getBoundingClientRect()              // 静止态面板（整页正中）
    const PR = { x: pr.left, y: pr.top, w: pr.width, h: pr.height }
    const btn = psBtnRef.current || document.querySelector('button[aria-label="播放设置"]')
    const brc = btn ? btn.getBoundingClientRect() : null
    const bx = brc ? brc.left + brc.width / 2 : br.left + br.width / 2
    /* 盒子（动画期间）= 条那么宽、贴底 12；它的原点用来把绝对路径换算成 clip 坐标 */
    const ext = Math.max(0, Math.round(H - PR.y - PR.h) - 12)
    const boxLeft = PR.x + PR.w / 2 - br.width / 2
    const boxTop = H - 12 - (PR.h + ext)
    /* 口袋作画盒：条那么宽，从条沿往上够到口袋最高点（面板越高种子越大，不写死） */
    const room = psPouchRoom(PR.h)
    const pouchBox = { x: br.left, y: br.top - room, w: br.width, h: room }
    return {
      PW: PR.w, PH: PR.h, W: br.width, ext, pouchBox,
      m: {
        bl: br.left, bt: br.top, bw: br.width, bh: br.height, R, bx, PR,
        offPouch: { x: pouchBox.x, y: pouchBox.y },
        offDrop: { x: boxLeft, y: boxTop },
      },
    }
  }
  /* 把一帧写到四个元素上：料（blob）、条边（svg）、面板、内容 */
  const psApply = (el, s) => {
    const body = psBlobBodyRef.current
    if (body) {
      body.style.clipPath = s.on ? `path("${s.pouch}")` : 'inset(0 100% 100% 0)'
      const boxTopAbs = psGeoRef.current.m ? psGeoRef.current.m.offPouch.y : 0
      body.style.setProperty('--bt', `${Math.round(s.pouchTop - boxTopAbs)}px`)
      body.style.setProperty('--bh', `${Math.round(s.pouchH)}px`)
    }
    if (psRimRef.current) psRimRef.current.setAttribute('d', s.rim || '')
    if (psRimBaseRef.current) {
      psRimBaseRef.current.setAttribute('d', s.rimBase || '')
      if (s.rimDash) psRimBaseRef.current.setAttribute('stroke-dasharray', s.rimDash)
      else psRimBaseRef.current.removeAttribute('stroke-dasharray')
    }
    if (psDropRef.current) {
      psDropRef.current.setAttribute('d', s.dropAbs || '')
      psDropRef.current.style.opacity = s.on ? '0' : String(Math.max(0, s.dropRimOp))
    }
    el.style.clipPath = s.on ? 'inset(0 100% 100% 0)' : `path("${s.drop}")`
    el.style.setProperty('--ps-fill', s.sheetFill.toFixed(3))
    el.style.setProperty('--ps-line', s.lineOp.toFixed(3))
    el.style.setProperty('--ps-sh', s.shOp.toFixed(3))
    const inner = el.querySelector('.ps-inner')
    if (inner) {
      inner.style.opacity = s.on ? '0' : String(s.contentOp)
      inner.style.transform = `translate(${s.dx.toFixed(2)}px, ${s.dy.toFixed(2)}px) scale(${s.ss.toFixed(4)})`
      /* 两条模糊叠着走：s.blur 是「形状还没稳定」（缩小时按比例糊，防止小样露出细节），
         s.contentBlur 是「内容过渡」（V2：旧内容先糊、形状到位、再清楚）。
         合并成一个 filter 串写，别分两次赋值（后一次会覆盖前一次）。 */
      const fb = (s.blur || 0) + (s.contentBlur || 0)
      inner.style.filter = fb > 0.05 ? `blur(${fb.toFixed(2)}px)` : ''
    }
  }
  /* 只吃 ref 与常量，引用恒定：这样依赖它的 effect 不会每次渲染重跑（重跑＝动画重播） */
  const psRun = useCallback((el, dir, done) => {
    const g = psGeoRef.current
    cancelAnimationFrame(psRafRef.current)
    if (!g.m) { done?.(); return }
    /* 用户要求减少动态效果时不播形变：退化成 1ms 的一帧到位 */
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    const dur = reduce ? 1 : (dir > 0 ? PS_DUR.in : PS_DUR.out) * 1000 * (import.meta.env.DEV ? (window.__psSlow || 1) : 1)
    if (import.meta.env.DEV) { window.__psDur = dur; window.__psT0 = performance.now() }
    const t0 = performance.now()
    /* 起始那一帧同步写上去：盒子刚撑成 920 宽、面板那一刻还是整块不透明的大板，
       要等到下一次 rAF 才藏起来。窗口被遮挡时 rAF 会被节流到几帧每秒，中间那段
       就会在那几帧里露一个大板 —— 所以第 0 帧不等 rAF。 */
    psApply(el, psGeom(dir > 0 ? 0 : 1, g.m))
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur)
      const t = dir > 0 ? p : 1 - p                // 退场 = 同一条 t 倒放
      psApply(el, psGeom(t, g.m))
      if (p < 1) psRafRef.current = requestAnimationFrame(tick)
      else done?.()
    }
    psRafRef.current = requestAnimationFrame(tick)
  }, [])
  useLayoutEffect(() => {
    if (!showPlayerSettings) return
    const el = psPopRef.current
    if (!el) return
    psGeoRef.current = psMeasure(el)
    if (import.meta.env.DEV) { window.__psGeo = psGeoRef.current; window.__psG = psGeom }
    /* blob 的盒子钉死在条的上沿：高度按面板尺寸算（口袋最高点 = 丝长 + 种子高） */
    const bw = psBlobRef.current
    const box = psGeoRef.current.pouchBox
    if (bw && box) {
      bw.style.left = `${box.x}px`
      bw.style.top = `${box.y}px`
      bw.style.width = `${box.w}px`
      bw.style.height = `${box.h}px`
    }
    psBoxOn(el)
    psRun(el, +1, () => psBoxOff(el))
    if (import.meta.env.DEV) {
      // 取帧钩子：__psStop() 停掉 rAF，__psPaint(t) 把某一刻的形状直接钉上去
      installPsDevHooks({
        stop: () => { cancelAnimationFrame(psRafRef.current); return 'stopped' },
        paint: (t) => {
          const g = psGeoRef.current
          if (!g.m) return 'no-geo'
          psBoxOn(el)                       // 钉帧时盒子必须是撑开的状态
          const s = psGeom(t, g.m)
          psApply(el, s)
          return JSON.stringify({ t, ss: +s.ss.toFixed(3), dy: +s.dy.toFixed(1), dx: +s.dx.toFixed(1), on: s.on, fill: +s.sheetFill.toFixed(2), line: +s.lineOp.toFixed(2), sh: +s.shOp.toFixed(2) })
        },
      })
    }
    return () => cancelAnimationFrame(psRafRef.current)
  }, [showPlayerSettings, psRun])
  const [showShortcuts, setShowShortcuts] = useState(false) // P2-09：快捷键说明弹层
  const [closeAction, setCloseActionState] = useState('quit') // 关窗行为：quit 退出 | tray 收进托盘
  useEffect(() => {
    ElectronAPI()?.getCloseAction?.().then((a) => { if (a === 'tray' || a === 'quit') setCloseActionState(a) }).catch(() => {})
    const off = ElectronAPI()?.onCloseActionChanged?.((a) => setCloseActionState(a))
    return off
  }, [])
  const changeCloseAction = (a) => {
    setCloseActionState(a)
    ElectronAPI()?.setCloseAction?.(a)
  }
  // P2-11：主题 / 字号。从磁盘读回后应用到 <html>，渲染层 CSS 变量随之切换。
  const [theme, setTheme] = useState('light')
  const [fontScale, setFontScale] = useState(1)
  useEffect(() => {
    ElectronAPI()?.getUISettings?.().then((s) => {
      const t = s?.theme === 'dark' ? 'dark' : 'light'
      const f = FONT_SCALES.includes(s?.fontScale) ? s.fontScale : DEFAULT_FONT_SCALE
      setTheme(t); setFontScale(f)
      const solid = s?.reduceTransparency === true
      setReduceTransparency(solid)
      const root = document.documentElement
      root.setAttribute('data-theme', t)
      root.setAttribute('data-transparency', solid ? 'solid' : 'clear')
      root.style.setProperty('--fs', String(f))
    }).catch(() => {})
  }, [])
  const changeTheme = (t) => {
    setTheme(t)
    document.documentElement.setAttribute('data-theme', t)
    ElectronAPI()?.setUISettings?.({ theme: t })
  }
  const changeFontScale = (f) => {
    setFontScale(f)
    document.documentElement.style.setProperty('--fs', String(f))
    ElectronAPI()?.setUISettings?.({ fontScale: f })
  }
  // 降低透明度：材质从「折射玻璃」退化为实色面。属无障碍偏好，与主题/字号同一条设置通道。
  const [reduceTransparency, setReduceTransparency] = useState(false)
  const changeReduceTransparency = (v) => {
    const solid = !!v
    setReduceTransparency(solid)
    document.documentElement.setAttribute('data-transparency', solid ? 'solid' : 'clear')
    rebuildGlass()
    ElectronAPI()?.setUISettings?.({ reduceTransparency: solid })
  }
  // 自定义整窗背景：图片压成 dataURL 存 localStorage，壁纸层与设置页共用一套状态
  const [wall, setWall] = useState(() => getWall())
  const wallInputRef = useRef(null)
  const pickWall = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const { dataUrl, lum } = await fileToWallDataUrl(file)
      setWall(setWallSrc(dataUrl, lum))
      setToast({ text: '背景已更换' })
    } catch (err) {
      setToast({ text: err?.message === '不是图片' ? '请选择图片文件' : '这张图存不下，换一张小一点的' })
    }
  }
  const resetWall = () => {
    setWall(setWallSrc(null))
    setToast({ text: '已恢复内置背景' })
  }
  const changeWallVeil = (v) => setWall(setWallVeil(theme === 'dark', v))
  const changeWallInk = (m) => setWall(setWallInk(m))
  // 背景太暗时把整套 token 翻成深色版（浅字 + 暗面板），否则深灰正文会沉进图里
  useEffect(() => {
    const root = document.documentElement
    if (inkFor(wall, theme === 'dark') === 'light') root.setAttribute('data-ink', 'light')
    else root.removeAttribute('data-ink')
  }, [wall, theme])
  const [ctxMenu, setCtxMenu] = useState(null) // 右键菜单 { x, y, track, index, listId }（上移供键盘 effect 依赖）
  const [eqOn, setEqOn] = useState(false)                  // 均衡器开关
  const [eqBands, setEqBands] = useState({ low: 0, mid: 0, high: 0 }) // 均衡器三段增益（dB）
  const sleepEndRef = useRef(0)                            // 定时结束时间戳
  const audioGraphRef = useRef(null)                       // U15 均衡器 Web Audio 图
  const [audioEpoch, setAudioEpoch] = useState(0)          // N-P1-01：EQ 拆线后重建 audio 元素，解除 Web Audio 永久接管
  const searchTokenRef = useRef(0)                         // F-03：搜索令牌，让过期结果无法覆盖最新结果

  // N-P1-07/K-01：本地曲库独立持久化（此前只存在于播放队列内存，重启即丢）
  const [localLibrary, setLocalLibrary] = useState(() => {
    try {
      const a = JSON.parse(localStorage.getItem('xx-local-library') || '[]')
      return Array.isArray(a) ? a.filter((t) => t && t.source === 'local' && t.path) : []
    } catch { return [] }
  })
  // 与 localLibrary 同步的最新值：给回调里读取（避免闭包拿到旧数组，也避免在 setState updater 里写盘）
  const localLibraryRef = useRef([])
  const persistLocalLibrary = useCallback((next) => {
    localLibraryRef.current = next
    setLocalLibrary(next)
    try { localStorage.setItem('xx-local-library', JSON.stringify(next)) } catch (_) {}
  }, [])
  // 兜底同步：若将来有人绕过 persistLocalLibrary 直接 setLocalLibrary，ref 也不会落后
  useEffect(() => { localLibraryRef.current = localLibrary }, [localLibrary])

  // 自建歌单：{ id, name, tracks:[], createdAt }，磁盘持久化（与续播状态同一套机制）
  const [myPlaylists, setMyPlaylists] = useState([])
  const myPlaylistsRef = useRef([])   // 与 myPlaylists 同步的最新值，供 persistPlaylists 的函数式更新读取
  const playlistsLoadedRef = useRef(false)
  useEffect(() => {
    const api = ElectronAPI()
    if (!api?.loadPlaylists) { playlistsLoadedRef.current = true; return }
    api.loadPlaylists().then((data) => {
      if (Array.isArray(data)) {
        const list = data.filter((p) => p && p.id && Array.isArray(p.tracks))
        myPlaylistsRef.current = list
        setMyPlaylists(list)
      }
      playlistsLoadedRef.current = true
    }).catch(() => { playlistsLoadedRef.current = true })
  }, [])
  const persistPlaylists = useCallback((nextOrFn) => {
    // 支持函数式更新：同一 tick 连续两次增删改也不会基于过期快照互相覆盖。
    // 最新值另存一份 ref（同步写），避免"在 setState updater 里写盘"这种副作用。
    const value = typeof nextOrFn === 'function' ? nextOrFn(myPlaylistsRef.current) : nextOrFn
    myPlaylistsRef.current = value
    setMyPlaylists(value)
    if (!playlistsLoadedRef.current) return   // 恢复完成前不写盘，避免空列表覆盖磁盘
    ElectronAPI()?.savePlaylists?.(value)?.catch?.(() => {})
  }, [])
  const [playlistDialog, setPlaylistDialog] = useState(null) // { mode:'create'|'rename', id?, name }
  const [playlistName, setPlaylistName] = useState('')
  const [addToPlaylistFor, setAddToPlaylistFor] = useState(null) // 右键「加入歌单」时存 track(s)
  // N16-23：拖拽索引用 ref 承载，让 TrackRow 的拖拽回调引用稳定（memo 比较器才能生效）
  const dragIndexRef = useRef(null)   // 拖拽起点索引
  const dragListIdRef = useRef(null)  // 拖拽所属歌单 id（自建歌单拖拽用）
  const dragTrackRef = useRef(null)   // 批 6：被拖起的曲目本体，供跨列表落点读取
  const [queueSelectMode, setQueueSelectMode] = useState(false) // 队列批量管理模式
  const [queueSelected, setQueueSelected] = useState(new Set())  // 选中的队列索引
  const [downloads, setDownloads] = useState([])   // 下载管理列表
  const refreshDownloads = useCallback(() => {
    ElectronAPI()?.listDownloads?.().then((list) => setDownloads(Array.isArray(list) ? list : [])).catch(() => {})
  }, [])

  const createPlaylist = useCallback((name) => {
    const clean = String(name || '').trim()
    if (!clean) return
    const p = { id: 'pl-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), name: clean, tracks: [], createdAt: Date.now() }
    persistPlaylists((prev) => [...prev, p])
    setToast({ text: `已创建歌单「${clean}」` })
  }, [persistPlaylists])
  const renamePlaylist = useCallback((id, name) => {
    const clean = String(name || '').trim()
    if (!clean) return
    persistPlaylists((prev) => prev.map((p) => p.id === id ? { ...p, name: clean } : p))
  }, [persistPlaylists])
  const deletePlaylist = useCallback((id) => {
    const p = myPlaylistsRef.current.find((x) => x.id === id)
    persistPlaylists((prev) => prev.filter((x) => x.id !== id))
    if (p) setToast({ text: `已删除歌单「${p.name}」` })
  }, [persistPlaylists])
  // 加歌去重：同一 baseKey 只留一份（用列表 key 前缀前的原始 key 判断）
  const addTracksToPlaylist = useCallback((id, tracks) => {
    if (!id || !tracks?.length) return
    const pl = myPlaylistsRef.current.find((p) => p.id === id)
    if (!pl) return
    const existing = new Set(pl.tracks.map((t) => baseKey(t.key)))
    const fresh = tracks.filter((t) => !existing.has(baseKey(t.key)))
    if (!fresh.length) { setToast({ text: '这些歌曲已在歌单中' }); return }
    persistPlaylists((prev) => prev.map((p) => p.id === id ? { ...p, tracks: [...p.tracks, ...fresh] } : p))
    setToast({ text: `已加入 ${fresh.length} 首到「${pl.name}」` })
  }, [persistPlaylists])
  const removeTrackFromPlaylist = useCallback((id, index) => {
    persistPlaylists((prev) => prev.map((p) => p.id === id
      ? { ...p, tracks: p.tracks.filter((_, i) => i !== index) } : p))
  }, [persistPlaylists])
  // 拖拽排序：把 from 位置的曲目移到 to 位置
  const moveTrackInPlaylist = useCallback((id, from, to) => {
    if (from === to || from < 0 || to < 0) return
    persistPlaylists((prev) => prev.map((p) => {
      if (p.id !== id) return p
      const list = [...p.tracks]
      if (from >= list.length || to >= list.length) return p
      const [item] = list.splice(from, 1)
      list.splice(to, 0, item)
      return { ...p, tracks: list }
    }))
  }, [persistPlaylists])

  const [nav, setNav] = useState('library') // library | queue | qq | netease | lx | account
  const [view, setView] = useState('browse') // browse | stage
  const [source, setSource] = useState('qq') // 搜索使用的音源：qq | lx
  const [lxPlatform, setLxPlatform] = useState('')
  const [allFilter, setAllFilter] = useState('') // U16：全源搜索结果的来源筛选
  const [keyword, setKeyword] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchErr, setSearchErr] = useState('')
  const [searchNotice, setSearchNotice] = useState('') // H-03：部分音源无结果时的温和提示（非错误）
  const [searchSort, setSearchSort] = useState('default') // P2-12：default | durationAsc | durationDesc
  const [searchHistory, setSearchHistory] = useState(() => {
    try { const v = JSON.parse(localStorage.getItem('xx-search-history') || '[]'); return Array.isArray(v) ? v : [] } catch (_) { return [] }
  })
  const [playErr, setPlayErr] = useState('')
  // P2-07/N-P2-08：info/成功提示走独立通道，红色 playErr 只留给真错误；下载成功带路径与打开入口。
  const [toast, setToast] = useState(null) // { text, action?:{label,onClick} }
  // QQ 音乐发现页：我的收藏 / 猜你想听 / 热歌榜
  const [discover, setDiscover] = useState({
    favorite: null, recommend: null, radio: null, hot: null,
    neteaseFavorite: null, neteaseHeartbeat: null, neteaseRoaming: null, neteaseRadar: null,
    qishuiLiked: null, qishuiRecent: null, qishuiFeed: null, qishuiScene: null,
  })
  // 入口卡片下钻打开的列表：null 或 { kind, title, sub, total }
  const [detailList, setDetailList] = useState(null)
  // 汽水 4 张卡请求去重：避免 effect 因其他卡片数据回填反复重跑而重复发起慢速 feed 请求
  const qishuiReqRef = useRef({ liked: false, recent: false, feed: false, scene: false })
  // 网易云 4 张卡请求去重：私人漫游(20 次拉取)最慢，不能被其他卡片回填触发的 effect 重跑取消掉
  const neteaseReqRef = useRef({ favorite: false, heartbeat: false, roaming: false, radar: false })
  // QQ 4 张卡请求去重（P0-01）：失败回填新对象不再因依赖数组触发无限重请求
  const qqReqRef = useRef({ favorite: false, recommend: false, radio: false, hot: false })
  // 落雪聚合页：热门音乐列表
  const [lxHot, setLxHot] = useState(null)              // null=未加载（P2-14 按需），[]=空
  // 落雪聚合页：真实平台榜单（网易 toplist + 酷狗 rank）与主题歌单（搜索热度聚合）
  const [lxToplists, setLxToplists] = useState(null)   // null=加载中，[]=失败/空
  const [lxThemes, setLxThemes] = useState(null)       // null=未加载（P2-14 按需），[]=空
  const [lxHotLoading, setLxHotLoading] = useState(false)
  const [lxThemesLoading, setLxThemesLoading] = useState(false)
  const lxExploreReqRef = useRef(false)                 // 榜单请求去重
  const lxThemesReqRef = useRef(false)                  // 主题歌单按需加载去重
  const lxHotReqRef = useRef(false)                     // 热度推荐按需加载去重

  const [statuses, setStatuses] = useState({
    qq: { loggedIn: false, label: '' },
    netease: { loggedIn: false, label: '' },
    qishui: { loggedIn: false, label: '' },
  })
  const [loginPlatform, setLoginPlatform] = useState('qq')
  const [showLogin, setShowLogin] = useState(false)
  const [qrimg, setQrimg] = useState('')
  const [qrStatus, setQrStatus] = useState('')
  const [qrMsg, setQrMsg] = useState('')

  const [lyricOffset, setLyricOffset] = useState(0) // U14：歌词时间轴偏移（秒），修正 LRC 常见 0.2–1s 偏差
  const [desktopLyrics, setDesktopLyrics] = useState(false) // 桌面歌词浮窗开关
  // P2-13：手动歌词覆盖（本地 .lrc / 手动换源）。{ key, lines, label }，只对 key 匹配曲目生效。
  const [showLyricDialog, setShowLyricDialog] = useState(false)

  /* 四个弹层的焦点：打开送进面板、Tab 在面板内循环、关闭还焦到打开它的按钮。
     必须放在四个 state 之后 —— 它们分散在 83 / 330 / 547 / 553 行。 */
  useModalFocus(showPlayerSettings, psPopRef)
  useModalFocus(showShortcuts, shortcutsRef)
  useModalFocus(showLogin, loginRef)
  useModalFocus(showLyricDialog, lyricDialogRef)

  const current = currentIndex >= 0 ? playlist[currentIndex] : null
  // P2-10：下一首预告（纯派生，不切歌）。单曲循环显示本曲、随机显示提示、顺序播完即停显示结束。
  const nextUp = (() => {
    if (!current || playlist.length < 1) return null
    if (playMode === 'single') return { track: current, label: '单曲循环' }
    if (playMode === 'shuffle') return { track: null, label: '随机播放' }
    if (playMode === 'order' && currentIndex === playlist.length - 1) return { track: null, label: '播完即停' }
    const t = playlist[(currentIndex + 1) % playlist.length]
    return t && t !== current ? { track: t, label: '下一首' } : null
  })()

  useEffect(() => { playlistRef.current = playlist }, [playlist])
  useEffect(() => { currentIndexRef.current = currentIndex }, [currentIndex])

  // ---------- 登录态 ----------
  const refreshLoginStatus = useCallback(() => {
    const api = ElectronAPI()
    if (!api) return
    Promise.all([
      api.loginStatus?.().catch(() => ({})),
      api.neteaseStatus?.().catch(() => ({})),
      api.qishuiStatus?.().catch(() => ({})),
    ]).then(([qq, ne, qs]) => {
      // P1-11：QQ 采用 validated（Cookie 过期会被判为 false），避免界面显示"已登录"但收藏实为失效
      const qqOk = !!qq?.loggedIn && qq?.validated !== false
      setStatuses({
        qq: { loggedIn: qqOk, label: qqOk ? (qq.uin ? `QQ ${qq.uin}` : '') : '' },
        netease: { loggedIn: !!ne?.loggedIn, label: ne?.loggedIn ? (ne.nickname || '') : '' },
        qishui: { loggedIn: !!qs?.loggedIn, label: qs?.loggedIn ? (qs.nickname || '') : '' },
      })
    }).catch(() => {})
  }, [])

  useEffect(() => { refreshLoginStatus() }, [refreshLoginStatus])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(id)
  }, [toast])
  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current) }, [])
  useEffect(() => {
    const api = ElectronAPI()
    const off = api?.onDesktopLyricsHidden?.(() => setDesktopLyrics(false))
    return () => off?.()
  }, [])

  // N16-02：浮层互斥——同一时刻只保留一个浮层。哪个 state 从关→开，就关掉其它所有浮层。
  // 用 ref 记录上一帧快照，避免 setState 触发本 effect 反复执行。
  const overlaysPrevRef = useRef({})
  useEffect(() => {
    const now = {
      login: showLogin, settings: showPlayerSettings, shortcuts: showShortcuts,
      lyric: showLyricDialog, playlist: !!playlistDialog, addTo: !!addToPlaylistFor, ctx: !!ctxMenu,
    }
    const prev = overlaysPrevRef.current
    const opened = Object.keys(now).filter((k) => now[k] && !prev[k])
    overlaysPrevRef.current = now
    if (opened.length === 0) return
    const keep = opened[opened.length - 1]
    if (keep !== 'login' && showLogin) closeLogin()
    if (keep !== 'settings' && showPlayerSettings) closePlayerSettings()
    if (keep !== 'shortcuts' && showShortcuts) setShowShortcuts(false)
    if (keep !== 'lyric' && showLyricDialog) setShowLyricDialog(false)
    if (keep !== 'playlist' && playlistDialog) setPlaylistDialog(null)
    if (keep !== 'addTo' && addToPlaylistFor) setAddToPlaylistFor(null)
    if (keep !== 'ctx' && ctxMenu) setCtxMenu(null)
    // closePlayerSettings 是每次渲染新建的普通函数；列进依赖会让这段互斥逻辑每个 commit 都跑一遍。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLogin, showPlayerSettings, showShortcuts, showLyricDialog, playlistDialog, addToPlaylistFor, ctxMenu])

  const startLogin = async (platform = 'qq', type = 'qq') => {
    const api = ElectronAPI()
    const p = PLATFORM[platform] ? platform : 'qq'
    setLoginPlatform(p)
    setShowLogin(true)
    setQrimg('')
    setQrStatus('loading')
    setQrMsg('正在获取二维码…')
    if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null }
    // M-12：新开登录弹窗先清掉旧的关窗定时器，避免 900ms 内换平台时新弹窗被误关
    if (loginCloseTimerRef.current) { clearTimeout(loginCloseTimerRef.current); loginCloseTimerRef.current = null }
    // 浏览器预览（无 ElectronAPI）下也要给明确回报，不能对着 undefined 调成员
    if (!api) { setQrStatus('error'); setQrMsg('请在桌面应用中使用扫码登录'); return }
    try {
      const createFn = api[PLATFORM[p].create]
      const checkFn = api[PLATFORM[p].check]
      const res = p === 'qq' ? await createFn(type) : await createFn()
      if (!res?.ok) { setQrStatus('error'); setQrMsg(res?.msg || '获取二维码失败'); return }
      setQrimg(res.qrimg)
      setQrStatus('waiting')
      setQrMsg(PLATFORM[p].scanHint)
      // 用"上一次返回后再排下一次"的链式 setTimeout：检查接口慢于 2s 时不会叠加并发请求
      const tick = async () => {
        try {
          const check = await checkFn()
          if (check.code === 802) {
            setQrStatus('scanned'); setQrMsg(check.msg || '已扫码，请在手机上确认')
          } else if (check.code === 801) {
            // 继续等待
          } else if (check.ok && (check.code === 200 || check.code === 803)) {
            if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null }
            setQrStatus('success'); setQrMsg('登录成功')
            refreshLoginStatus()
            // P1-15：保存句柄，900ms 内关闭重开不会误关新弹窗
            if (loginCloseTimerRef.current) clearTimeout(loginCloseTimerRef.current)
            loginCloseTimerRef.current = setTimeout(() => { setShowLogin(false); loginCloseTimerRef.current = null }, 900)
          } else {
            if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null }
            setQrStatus(check.code === 800 ? 'expired' : 'error')
            setQrMsg(check.msg || '登录失败')
          }
        } catch (_) { /* 网络抖动忽略 */ }
        if (pollRef.current) pollRef.current = setTimeout(tick, 2000)
      }
      pollRef.current = setTimeout(tick, 2000)
    } catch (e) {
      setQrStatus('error'); setQrMsg(e.message || '获取二维码失败')
    }
  }

  const closeLogin = () => {
    if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null }
    if (loginCloseTimerRef.current) { clearTimeout(loginCloseTimerRef.current); loginCloseTimerRef.current = null }
    setShowLogin(false)
  }

  const doLogout = async (platform) => {
    const api = ElectronAPI()
    if (platform === 'netease') await api?.neteaseLogout?.()
    else if (platform === 'qishui') await api?.qishuiLogout?.()
    else await api?.loginLogout?.()
    refreshLoginStatus()
  }


  // ---------- 续播 ----------
  // 恢复 / 落盘 / 节流 / 退出兜底已整块搬到 usePlaybackRestore（hooks/usePlaybackRestore.js）。
  // 落盘时机全在 hook 内部（播放态变化、每 15s、卸载 flush），App 不需要再持有 persistPlayback。
  usePlaybackRestore({
    audioRef, playlistRef, currentIndexRef, logicalIndexRef, restoreSeekRef,
    playContextRef, restoredRef, shuffleBagRef,
    volume, muted, playMode, playbackRate, lyricOffset,
    playlist, currentIndex, isPlaying,
    setPlaylist, setCurrentIndex, setVolume, setMuted, setPlayMode, setPlaybackRate,
    setLyricOffset, setCurrentTime: publishTime,
  })

  // ---------- 播放内核（hooks/usePlaybackKernel.js） ----------
  const {
    play, retryPlay,
    resetCurrentAfterRemoval,
    removeFromQueue, clearQueue, removeSelectedFromQueue,
    onDragStartStable, onDragEndStable, onDropQueue, onDropPlaylist, dropOnQueue,
    toggleQueueSelect, confirmRemoveFromQueue,
    enqueueTracks, addAndPlay, playAll, shuffleAll, playFromList,
    nextTrack, prevTrack, togglePlay,
  } = usePlaybackKernel({
    audioRef, playTokenRef, failedTrackRef, restoreSeekRef,
    playlistRef, currentIndexRef, logicalIndexRef, bufferingRef,
    playContextRef, contextListsRef, shuffleBagRef,
    audioGraphRef, teardownEqRef, dragIndexRef, dragListIdRef, dragTrackRef,
    shuffle, playMode,
    setPlaylist, setCurrentIndex, setIsPlaying, setIsBuffering, setCurrentTime: publishTime,
    setDuration, setPlayErr, setHistory, setPlayMode, setQueueSelected, setQueueSelectMode,
    moveTrackInPlaylist,
  })

  // 最近播放写盘：从 setHistory 的 updater 里挪出来，避免 updater 带副作用（StrictMode 会跑两遍）
  useEffect(() => {
    try { localStorage.setItem('xx-history', JSON.stringify(history)) } catch (_) {}
  }, [history])

  // ---------- 导入 ----------
  const importTracks = async (folder) => {
    const api = ElectronAPI()
    const files = folder ? await api?.openAudioFolder?.() : await api?.openAudioFiles?.()
    if (files?.length) {
      const tracks = files.map(toLocalTrack)
      // N-P1-07/K-01：导入即落库持久化，重启后本地曲库不再清空
      // M-07：合并后的整库供切歌上下文引用（此前只含本次导入批次，下一首只在那批里打转）
      const have = new Set(localLibrary.map((t) => t.key))
      const wholeLib = [...localLibrary, ...tracks.filter((t) => !have.has(t.key))]
      // 统一走 persistLocalLibrary：state 与 localStorage 只有一处写入口
      persistLocalLibrary(wholeLib)
      addAndPlay(tracks)
      // M-07：导入后切歌限定在整库内，用 ctxId 指向 contextListsRef（id 是死字段）
      contextListsRef.current.local = wholeLib
      playContextRef.current = { list: wholeLib, ctxId: 'local', id: '', random: false, bagKey: '' }
    }
  }

  // 从本地曲库删除单条：同步磁盘、队列与播放上下文；正在播的那首要停掉。
  const removeFromLibrary = useCallback((index) => {
    const track = localLibrary[index]
    if (!track) return
    const next = localLibrary.filter((_, i) => i !== index)
    persistLocalLibrary(next)
    contextListsRef.current.local = next
    if (playContextRef.current?.ctxId === 'local' && playContextRef.current.list?.length) {
      playContextRef.current = { ...playContextRef.current, list: next }
    }
    // 队列里同源同 key 的条目一并移除
    const qi = playlistRef.current.findIndex((t) => baseKey(t.key) === baseKey(track.key))
    if (qi >= 0) {
      const qnext = playlistRef.current.filter((_, i) => i !== qi)
      playlistRef.current = qnext
      setPlaylist(qnext)
      if (qi === currentIndexRef.current) {
        // 与队列两条入口共用同一份收尾（作废令牌、收回缓冲、索引归 -1、进度归零）
        resetCurrentAfterRemoval()
      } else if (qi < currentIndexRef.current) {
        currentIndexRef.current--; logicalIndexRef.current--
        setCurrentIndex(currentIndexRef.current)
      }
    }
  }, [localLibrary, persistLocalLibrary, resetCurrentAfterRemoval])

  // 本地曲库去重：按 key 保留首次导入的条目（key 通常是路径或平台ID）
  const dedupeLibrary = useCallback(() => {
    const seen = new Set()
    const next = localLibrary.filter((t) => {
      if (seen.has(t.key)) return false
      seen.add(t.key)
      return true
    })
    const removed = localLibrary.length - next.length
    if (!removed) { setToast({ text: '没有重复歌曲' }); return }
    persistLocalLibrary(next)
    contextListsRef.current.local = next
    setToast({ text: `已去除 ${removed} 首重复` })
  }, [localLibrary, persistLocalLibrary])

  // ---------- 搜索（hooks/useSearch.js） ----------
  const { doSearch, clearSearchHistory, handleGlobalSearch, runSearchFromHistory } = useSearch({
    source, lxPlatform, keyword, searchTokenRef,
    setSearching, setSearchErr, setSearchResults, setSearchNotice,
    setNav, setView, setAllFilter, setKeyword, setSearchHistory,
  })

  const selectNav = (key) => {
    setNav(key)
    setView('browse')
    setDetailList(null)
    // P0-04：所有导航项统一清空搜索态/错误态，切到网易云不会残留全源搜索结果挡住卡片
    if (key === 'qq' || key === 'lx' || key === 'netease' || key === 'qishui') {
      setSource(key)
      setSearchResults([])
      setSearchErr('')
      setSearchNotice('')
      searchTokenRef.current++   // F-03：让进行中的搜索失效，切页后旧结果不得回填
    }
    if (key === 'downloads') refreshDownloads()
  }

  // ---------- QQ 发现页数据：进入 QQ 页时加载收藏 / 推荐 / 热歌榜 ----------
  useEffect(() => {
    if (nav !== 'qq' || view !== 'browse') return
    const api = ElectronAPI()
    if (!api?.qqGuess) return
    // P0-01：用请求锁保证每个接口只发一次，依赖数组不带 discover 自身字段，
    // 避免"失败 → 回填新对象 → 依赖变化 → 再次请求"的无限循环。
    const put = (key, res) => setDiscover((d) => ({ ...d, [key]: res }))
    const fail = () => ({ ok: false, msg: '加载失败' })
    const req = qqReqRef.current
    // 猜你想听：QQ 官方个性化推荐（雷达），取 20 页约 100 首不重复曲目做随机池
    if (!req.recommend) { req.recommend = true; api.qqGuess(20).then((res) => put('recommend', res)).catch(() => put('recommend', fail())) }
    // 猜你喜欢电台（get_radio_track id=99），取 20 页约 100 首不重复曲目做随机池
    if (!req.radio && api.qqRadioTrack) { req.radio = true; api.qqRadioTrack(20).then((res) => put('radio', res)).catch(() => put('radio', fail())) }
    // 热歌榜（无需登录，入口卡 → 列表，取全部）
    if (!req.hot) { req.hot = true; api.qqHot().then((res) => put('hot', res)).catch(() => put('hot', fail())) }
    // 收藏（需登录，取全部歌曲）
    if (statuses.qq.loggedIn) {
      if (!req.favorite) { req.favorite = true; api.qqFavorite().then((res) => put('favorite', res)).catch(() => put('favorite', fail())) }
    } else {
      // 退出登录后清空收藏数据和请求标记，下次登录可重新拉取
      if (discover.favorite) { req.favorite = false; setDiscover((d) => ({ ...d, favorite: null })) }
    }
    // 只跟登录态走：discover.favorite 在这里只是"要不要顺手清掉旧收藏"的判断，
    // 列进依赖会让整个发现页接口每当数据回填就重跑一遍（和 P0-01 的请求锁设计冲突）。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav, view, statuses.qq.loggedIn])

  // ---------- 落雪聚合页：P2-14 首屏请求预算 ----------
  // 进入落雪页只拉官方榜单（1 个 lx-toplist 请求）；主题歌单（12 次聚合搜索）与
  // 热度推荐（3 次聚合搜索）改为用户点「加载」时才请求，避免冷启动并发几百个 HTTP。
  useEffect(() => {
    if (nav !== 'lx' || view !== 'browse') return
    const api = ElectronAPI()
    if (!api?.lxToplist || lxExploreReqRef.current) return
    lxExploreReqRef.current = true
    api.lxToplist().then((res) => {
      const boards = res?.ok && Array.isArray(res.boards) ? res.boards : []
      setLxToplists(boards)
      if (!boards.length) lxExploreReqRef.current = false // 失败复位，切走再切回可重试
    }).catch(() => { setLxToplists([]); lxExploreReqRef.current = false })
  }, [nav, view])

  // 按需加载主题歌单（多组热词并发搜索，按排名加权聚合）
  const loadLxThemes = () => {
    const api = ElectronAPI()
    if (!api?.lxSearch || lxThemesReqRef.current) return
    lxThemesReqRef.current = true
    setLxThemesLoading(true)
    Promise.all(LX_THEMES.map(async (theme) => {
      const results = await Promise.all(theme.words.map((w) => api.lxSearch(w, '', 250, true).catch(() => null)))
      return { ...theme, tracks: heatRank(results) }
    })).then((themes) => {
      setLxThemes(themes)
      if (!themes.some((t) => t.tracks.length)) lxThemesReqRef.current = false // 全空允许重试
    }).catch(() => { setLxThemes([]); lxThemesReqRef.current = false })
      .finally(() => setLxThemesLoading(false))
  }

  // 按需加载热度推荐（多热词并发搜索，按排名加权）。允许重复点击刷新。
  const loadLxHot = () => {
    const api = ElectronAPI()
    if (!api?.lxSearch || lxHotReqRef.current) return
    lxHotReqRef.current = true
    setLxHotLoading(true)
    const words = ['热门', '流行', '抖音']
    Promise.all(words.map((w) => api.lxSearch(w, '', 250, true).catch(() => null)))
      .then((results) => { setLxHot(heatRank(results)) })
      .catch(() => setLxHot([]))
      .finally(() => { setLxHotLoading(false); lxHotReqRef.current = false })
  }

  // ---------- 网易云发现页：进入网易云页且已登录时加载收藏/心动/漫游/雷达 ----------
  useEffect(() => {
    if (nav !== 'netease' || view !== 'browse') return
    const api = ElectronAPI()
    if (!api?.neteaseHeartbeat) return
    // 数据回填始终生效：App 组件不会卸载，setState 安全；即使 effect 重跑，先到的结果也要写入，
    // 否则配合 req 锁会让卡片永久停在加载中。
    const put = (key, res) => setDiscover((d) => ({ ...d, [key]: res }))
    const fail = (key) => ({ ok: false, msg: '加载失败' })
    const req = neteaseReqRef.current
    // 我的收藏（需登录）
    if (statuses.netease.loggedIn) {
      if (!req.favorite) {
        req.favorite = true
        // 失败要解锁：否则卡片永远停在"加载失败"，再进此页也不会重试
        api.neteaseFavorite?.().then((res) => put('neteaseFavorite', res)).catch(() => { req.favorite = false; put('neteaseFavorite', fail()) })
      }
    } else if (discover.neteaseFavorite?.ok) {
      setDiscover((d) => ({ ...d, neteaseFavorite: null }))
    }
    // 心动模式 / 私人漫游 / 私人雷达（均需登录）
    if (statuses.netease.loggedIn) {
      if (!req.heartbeat) { req.heartbeat = true; api.neteaseHeartbeat?.().then((res) => put('neteaseHeartbeat', res)).catch(() => { req.heartbeat = false; put('neteaseHeartbeat', fail()) }) }
      if (!req.roaming) { req.roaming = true; api.neteaseRoaming?.().then((res) => put('neteaseRoaming', res)).catch(() => { req.roaming = false; put('neteaseRoaming', fail()) }) }
      if (!req.radar) { req.radar = true; api.neteaseRadar?.().then((res) => put('neteaseRadar', res)).catch(() => { req.radar = false; put('neteaseRadar', fail()) }) }
    } else {
      // 退出登录后清空这三张卡数据和请求标记
      if (discover.neteaseHeartbeat || discover.neteaseRoaming || discover.neteaseRadar) {
        neteaseReqRef.current = { favorite: false, heartbeat: false, roaming: false, radar: false }
        setDiscover((d) => ({ ...d, neteaseHeartbeat: null, neteaseRoaming: null, neteaseRadar: null }))
      }
    }
    // 同上：discover.* 只是"要不要清旧数据"的标记，不作为依赖。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav, view, statuses.netease.loggedIn])

  // ---------- 汽水发现页：进入汽水页且已登录时加载喜欢/最近播放/推荐流/场景电台 ----------
  useEffect(() => {
    if (nav !== 'qishui' || view !== 'browse') return
    const api = ElectronAPI()
    if (!api?.qishuiFeed) return
    // 不要因切页 cleanup 丢弃进行中的请求结果：req 锁保证每个请求只发一次，
    // 若这里再 cancelled 掉回填，切走再切回就永久停在「加载中」。App 不卸载，setState 安全。
    const put = (key, res) => setDiscover((d) => ({ ...d, [key]: res }))
    const fail = () => ({ ok: false, msg: '加载失败', list: [] })
    if (statuses.qishui.loggedIn) {
      const req = qishuiReqRef.current
      if (!req.liked) { req.liked = true; api.qishuiLiked?.().then((res) => put('qishuiLiked', res)).catch(() => { req.liked = false; put('qishuiLiked', fail()) }) }
      if (!req.recent) { req.recent = true; api.qishuiRecent?.().then((res) => put('qishuiRecent', res)).catch(() => { req.recent = false; put('qishuiRecent', fail()) }) }
      if (!req.feed) { req.feed = true; api.qishuiFeed?.().then((res) => put('qishuiFeed', res)).catch(() => { req.feed = false; put('qishuiFeed', fail()) }) }
      if (!req.scene) { req.scene = true; api.qishuiSceneFeed?.().then((res) => put('qishuiScene', res)).catch(() => { req.scene = false; put('qishuiScene', fail()) }) }
    } else if (discover.qishuiLiked || discover.qishuiRecent || discover.qishuiFeed || discover.qishuiScene) {
      // 退出登录后清空汽水卡片数据和请求标记
      qishuiReqRef.current = { liked: false, recent: false, feed: false, scene: false }
      setDiscover((d) => ({ ...d, qishuiLiked: null, qishuiRecent: null, qishuiFeed: null, qishuiScene: null }))
    }
    // 同上：这些 discover.* 只用作"有没有旧数据要清"的标记，列进依赖会让整个发现页每当回填就重跑。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav, view, statuses.qishui.loggedIn])

  // ---------- 歌词（hooks/useLyrics.js） ----------
  const {
    lyrics, lyricOverride, lyricMsg, lyricSearching, lyricCandidates, lyricSearchKw,
    setLyricMsg, setLyricSearchKw, setLyricCandidates,
    loadLocalLyric, searchLyricCandidates, applyLyricCandidate, resetLyricOverride,
    currentLyricIndex,
  } = useLyrics({
    current, lyricOffset, view, lyricRef, desktopLyrics, isPlaying, setShowLyricDialog,
  })

  // ---------- 音频事件（hooks/useAudioEvents.js） ----------
  useAudioEvents({
    audioRef, seekingRef, sleepEndRef,
    volume, muted, playbackRate, sleepMinutes, audioEpoch,
    repeat, playMode, nextTrack,
    setIsPlaying, setCurrentTime: publishTime, setDuration, setSleepLeft, setSleepMinutes,
  })

  // ---------- 均衡器（hooks/useEqualizer.js） ----------
  const { teardownEq, toggleEq, setEqGain } = useEqualizer({
    audioRef, audioGraphRef, current,
    setEqBands, setEqOn, setPlayErr, setToast, setAudioEpoch,
  })
  teardownEqRef.current = teardownEq   // N-P1-01：供内核在切在线源前拆线

  // ---------- 全局键盘快捷键 ----------
  useEffect(() => {
    /* 桌面专属：按秒快进快退 / 按百分比跳播。直接改 currentTime，
       useAudioEvents 的 timeupdate 会推进度条，不需要额外通知。 */
    const seekBySeconds = (delta) => {
      const a = audioRef.current
      if (!a || !Number.isFinite(a.duration)) return
      a.currentTime = Math.max(0, Math.min(a.duration, a.currentTime + delta))
    }
    const seekToRatio = (ratio) => {
      const a = audioRef.current
      if (!a || !Number.isFinite(a.duration)) return
      a.currentTime = Math.max(0, Math.min(a.duration, a.duration * ratio))
    }
    const onKey = (e) => {
      /* 有任何浮层打开时，会抢焦点的键（搜索聚焦 / 跳设置 / 跳播）一律让位，
         否则焦点会跑到遮罩后面的搜索框里，弹窗的层级就断了。
         播放、切歌、音量不受此限制——边看歌词弹窗边空格暂停是正常操作。 */
      const overlayOpen = !!(ctxMenu || addToPlaylistFor || playlistDialog || showLyricDialog || showShortcuts || showPlayerSettings || showLogin)
      // M-13：Esc 按层级依次关闭最上层浮层——右键菜单 > 歌单弹层 > 播放设置 > 登录弹窗
      if (e.key === 'Escape') {
        if (ctxMenu) setCtxMenu(null)
        else if (addToPlaylistFor) setAddToPlaylistFor(null)
        else if (playlistDialog) setPlaylistDialog(null)
        else if (showLyricDialog) setShowLyricDialog(false)
        else if (showShortcuts) setShowShortcuts(false)
        else if (showPlayerSettings) closePlayerSettings()
        else if (showLogin) closeLogin()
        else if (view === 'stage') closeStageRef.current()
        return
      }
      /* Ctrl/Cmd+F：聚焦全局搜索。这一条放在输入框判断之前，
         因为它的语义和浏览器"查找"一致，在输入框里按也该跳回搜索栏。 */
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        if (overlayOpen || view === 'stage') return
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }
      const tag = e.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return
      // 控件自己已经处理过这个键（比如 .bar-info 的空格），不再走全局快捷键，避免"开浮层 + 切播放"双触发
      if (e.defaultPrevented) return
      // 空格：焦点落在按钮上时归按钮自己，不抢播放/暂停
      if (e.code === 'Space' && tag === 'BUTTON') return
      /* ---- 桌面专属键位（iOS 上没有，桌面键鼠是主力输入）---- */
      const mod = e.ctrlKey || e.metaKey
      // ? 打开 / 关闭这份说明：快捷键必须可发现，否则等于不存在
      if (e.key === '?') { e.preventDefault(); setShowShortcuts((v) => !v); return }
      // / 聚焦搜索框（已被 Ctrl+F 覆盖，但单手更顺）。全屏播放页是遮罩层，同样让位。
      if (e.key === '/' && !mod) { if (overlayOpen || view === 'stage') return; e.preventDefault(); searchInputRef.current?.focus(); searchInputRef.current?.select(); return }
      // Ctrl/Cmd+, 直达设置（Apple 约定）
      if (mod && e.key === ',') { if (overlayOpen || view === 'stage') return; e.preventDefault(); selectNav('settings'); return }
      // Shift+←/→ 或 Ctrl+←/→ 快退 / 快进 5 秒：← → 已用于切歌，必须带修饰键区分
      if ((mod || e.shiftKey) && e.code === 'ArrowRight') { e.preventDefault(); seekBySeconds(5); return }
      if ((mod || e.shiftKey) && e.code === 'ArrowLeft') { e.preventDefault(); seekBySeconds(-5); return }
      // 1–9 跳到 10%–90%：长曲目一次落位，比连按方向键快
      if (!mod && /^[1-9]$/.test(e.key)) { if (overlayOpen) return; e.preventDefault(); seekToRatio(Number(e.key) / 10); return }
      if (e.code === 'Space') { e.preventDefault(); togglePlay() }
      else if (e.code === 'ArrowRight') { e.preventDefault(); nextTrack() }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); prevTrack() }
      else if (e.code === 'ArrowUp') {
        e.preventDefault()
        const n = Math.min(1, Math.round((volume + 0.05) * 100) / 100)
        setVolume(n); setMuted(false); setVolHint(`音量 ${Math.round(n * 100)}%`)
      }
      else if (e.code === 'ArrowDown') {
        e.preventDefault()
        const n = Math.max(0, Math.round((volume - 0.05) * 100) / 100)
        setVolume(n); setVolHint(`音量 ${Math.round(n * 100)}%`)
      }
      else if (e.key === 'm' || e.key === 'M') setMuted((v) => !v)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // closePlayerSettings 是每次渲染新建的普通函数；列进依赖会让全局键盘监听每渲染重绑一次。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLogin, showPlayerSettings, showShortcuts, showLyricDialog, ctxMenu, addToPlaylistFor, playlistDialog, togglePlay, nextTrack, prevTrack, view, volume])

  // ---------- 系统集成（hooks/useSystemMedia.js） ----------
  useSystemMedia({ audioRef, isPlaying, current, togglePlay, nextTrack, prevTrack, setIsPlaying })

  const seek = (val) => {
    // 自绘滑杆（LiquidSlider）直接给数值；旧的原生 range 事件仍兼容
    const t = typeof val === 'number' ? val : Number(val?.target?.value)
    if (audioRef.current) audioRef.current.currentTime = t
    /* 拖动期间 timeupdate 被 seekingRef 挡住，这里必须主动推一次，否则进度条停在拖动前的位置 */
    publishTime(t)
  }

  const meta = current
    ? { title: current.title || '未知曲目', artist: current.artist || '未知歌手', image: current.image }
    : { title: '尚未播放', artist: '选择一首音乐开始', image: null }

  // 稳定的点击回调：按 listId 取该页面登记的列表，从 index 首开始播放
  const onTrackPlay = useCallback((listId, index) => {
    const isShuffle = SHUFFLE_LIST_IDS.includes(listId)
    playFromList(contextListsRef.current[listId], index, { random: isShuffle, bagKey: isShuffle ? listId : '', replaceQueue: true })
  }, [playFromList])

  // U12：下一首播放——把曲目插到当前播放项的紧后面；已在队列则移动到该位置
  const playNext = useCallback((track) => {
    if (!track) return
    const list = playlistRef.current
    const ci = currentIndexRef.current
    const dup = list.findIndex((t) => baseKey(t.key) === baseKey(track.key))
    let next
    if (dup >= 0) {
      next = list.filter((_, i) => i !== dup)
      // 移除后当前项的索引：若删的是当前项之前的，当前索引前移一位
      let insertAt = ci >= 0 ? (dup < ci ? ci : ci + 1) : next.length
      if (dup === ci) insertAt = ci // 当前项自己：留在原位（等价于不动）
      next.splice(Math.min(insertAt, next.length), 0, track)
      // N-P1-02：删掉当前项之前的曲目后，currentIndex 必须同步前移，
      // 否则"正在播放"高亮与 audio 实际曲目错位一位。
      if (ci >= 0 && dup < ci) {
        const newCi = ci - 1
        currentIndexRef.current = newCi
        setCurrentIndex(newCi)
      }
    } else {
      next = [...list]
      const at = ci >= 0 ? ci + 1 : next.length
      next.splice(at, 0, track)
    }
    playlistRef.current = next
    setPlaylist(next)
  }, [])

  // U15 离线缓存：下载在线曲目到本地曲库
  const [downloading, setDownloading] = useState('')
  const downloadTrack = useCallback(async (track) => {
    if (!track || track.source === 'local') return
    const api = ElectronAPI()
    if (!api?.downloadTrack) { setPlayErr('当前环境不支持下载'); return }
    setDownloading(track.key)
    try {
      const res = await api.downloadTrack(track)
      if (!res?.ok) throw new Error(res?.msg || '下载失败')
      // N-P1-03：用主进程返回的真实文件名/扩展名（QQ/汽水多为 m4a），不再硬编码 .mp3；
      // 保留在线曲目的标题/歌手/封面元数据。
      const local = {
        key: 'local:' + res.path, source: 'local', path: res.path,
        title: track.title || res.name, artist: track.artist || '未知歌手',
        image: track.image, duration: track.duration,
      }
      // 落库并持久化（N-P1-07/K-01），供"本地曲库"页重启后仍在
      // 不在 updater 里写盘：先算好最新整库，再交给唯一入口 persistLocalLibrary
      const libNow = localLibraryRef.current
      const nextLib = libNow.some((t) => t.key === local.key) ? libNow : [local, ...libNow]
      persistLocalLibrary(nextLib)
      // N-P1-03：只入队、不自动播放——下载不应打断用户正在听的歌
      const existing = new Set(playlistRef.current.map((t) => baseKey(t.key)))
      if (!existing.has(baseKey(local.key))) {
        const next = [...playlistRef.current, local]
        playlistRef.current = next
        setPlaylist(next)
      }
      // N-P2-08：明确告知保存位置并给打开入口，不再点完菜单就无声无息
      setToast({
        text: '已下载：' + res.name,
        action: { label: '打开所在文件夹', onClick: () => ElectronAPI()?.revealInFolder?.(res.path) },
      })
      refreshDownloads()
    } catch (e) {
      setPlayErr('下载失败：' + (e.message || e))
    } finally {
      setDownloading('')
    }
  }, [refreshDownloads, persistLocalLibrary])

  // 右键菜单：记录坐标与曲目上下文
  const onTrackContext = useCallback((e, track, index, listId) => {
    setCtxMenu({ x: e.clientX, y: e.clientY, track, index, listId })
  }, [])
  // M-02：双击/右键详情——先把这首切为当前播放曲，再进舞台页；
  // 否则舞台渲染的是 current（另一首），出现"点了 A 却看到 B"。
  const playThenStage = useCallback((track, index, listId) => {
    const cur = playlistRef.current[currentIndexRef.current]
    if (!cur || baseKey(cur.key) !== baseKey(track?.key || '')) {
      if (listId != null && index != null) onTrackPlay(listId, index)
      else if (track) play(track, currentIndexRef.current >= 0 ? currentIndexRef.current : 0)
    }
    setView('stage')
  }, [onTrackPlay, play])
  const onTrackDouble = playThenStage

  // 账号卡：定义在模块作用域（不再每次渲染新建组件类型），
  // 否则 currentTime 4Hz 重渲染会让账号卡每秒重挂载 4 次。
  // startLogin / doLogout 是每渲染新建的普通函数，直接进依赖会让 useMemo 每次都重算
  // （重算＝新的组件类型＝三张卡整棵重挂），所以这里用 ref 取最新值，依赖只留 statuses。
  const doLogoutRef = useRef(doLogout)
  doLogoutRef.current = doLogout
  const startLoginRef = useRef(startLogin)
  startLoginRef.current = startLogin
  const AccountCard = useMemo(() => {
    const Bound = ({ p }) => (
      <div className="account-card">
        <div className="account-icon">{p === 'qq' ? 'Q' : p === 'netease' ? '网' : '汽'}</div>
        <div className="account-info">
          <div className="account-name">{PLATFORM[p].name}</div>
          <div className="account-state"><span className={`login-dot ${statuses[p].loggedIn ? 'on' : ''}`} />{statuses[p].loggedIn ? `已登录${statuses[p].label ? ` · ${statuses[p].label}` : ''}` : '未登录'}</div>
        </div>
        {statuses[p].loggedIn
          ? <button className="logout-btn" onClick={() => doLogoutRef.current(p)}>退出</button>
          : <button className="login-btn" onClick={() => startLoginRef.current(p)}>扫码登录</button>}
      </div>
    )
    return Bound
  }, [statuses])

  // ---------- 搜索结果派生数据（P1-06：useMemo） ----------
  // 搜索页每次渲染都会 map 一遍全量结果（几十~上百条）再 sort，原先播放进度
  // 每次 timeupdate 触发的 setState 都会重跑一遍。这里按输入缓存，输入没变就复用。
  const searchPool = useMemo(
    () => searchResults.map((item) => toOnlineTrack(item, item.__source)),
    [searchResults],
  )
  const searchRows = useMemo(() => {
    // 按来源筛选：'' 全部；'lx' 落雪聚合（全部落雪免费源）；其余只含该平台官方源（不混入落雪版本）
    let tracks = allFilter ? searchPool.filter((t) => t.source === allFilter) : searchPool
    // P2-12：默认保持搜索相关性（平台轮转顺序）；时长排序时无时长者沉底
    if (searchSort !== 'default') {
      tracks = [...tracks].sort((a, b) => {
        const da = Number(a.duration) || 0, db = Number(b.duration) || 0
        if (!da && !db) return 0
        if (!da) return 1
        if (!db) return -1
        return searchSort === 'durationAsc' ? da - db : db - da
      })
    }
    return tracks
  }, [searchPool, allFilter, searchSort])
  // 只显示本次结果里实际有的来源，按固定顺序
  const searchSources = useMemo(
    () => SOURCE_FILTER_ORDER.filter((s) => searchPool.some((t) => t.source === s)),
    [searchPool],
  )

  // ---------- 内容区 ----------
  // 页面 JSX 已搬到 src/pages/*.jsx（纯镜像搬运，逻辑零改动）；这里只按 nav 分发
  // 用惰性 getter 构造 props：所有依赖都在渲染时才取值，不会踩到后续声明的 TDZ
  const buildPageProps = () => ({
    AccountCard,
    allFilter,
    audioRef,
    changeFontScale,
    changeReduceTransparency,
    changeTheme,
    changeWallInk,
    changeWallVeil,
    clearQueue,
    clearSearchHistory,
    closeStage,
    confirmRemoveFromQueue,
    contextListsRef,
    current,
    currentLyricIndex,
    dedupeLibrary,
    deletePlaylist,
    detailList,
    discover,
    doSearch,
    downloads,
    dragIndexRef,
    dragListIdRef,
    dragTrackRef,
    fontScale,
    history,
    importTracks,
    isPlaying,
    keyword,
    loadLxHot,
    loadLxThemes,
    localLibrary,
    lxHot,
    lxHotLoading,
    lxPlatform,
    lxThemes,
    lxThemesLoading,
    lxToplists,
    lyricOffset,
    lyricOverride,
    lyricRef,
    lyrics,
    meta,
    myPlaylists,
    nav,
    nextTrack,
    onDragEndStable,
    onDragStartStable,
    onDropPlaylist,
    onDropQueue,
    onTrackContext,
    onTrackDouble,
    onTrackPlay,
    openPlayerSettings,
    pickWall,
    playAll,
    playFromList,
    playlist,
    prevTrack,
    queueSelectMode,
    queueSelected,
    reduceTransparency,
    refreshDownloads,
    removeFromLibrary,
    removeSelectedFromQueue,
    removeTrackFromPlaylist,
    resetWall,
    runSearchFromHistory,
    searchErr,
    searchHistory,
    searchNotice,
    searchResults,
    searchRows,
    searchSort,
    searchSources,
    searching,
    selectNav,
    setAddToPlaylistFor,
    setAllFilter,
    setCurrentTime: publishTime,
    setDetailList,
    setHistory,
    setLxPlatform,
    setLyricCandidates,
    setLyricMsg,
    setLyricOffset,
    setLyricSearchKw,
    setPlaylistDialog,
    setPlaylistName,
    setQueueSelectMode,
    setQueueSelected,
    setSearchErr,
    setSearchResults,
    setSearchSort,
    setSearching,
    setShowLyricDialog,
    setShowPlayerSettings,
    setToast,
    setView,
    shuffleAll,
    startLogin,
    statuses,
    theme,
    togglePlay,
    toggleQueueSelect,
    wall,
    wallInputRef,
  })

  // 页面一律按元素渲染（<X {...p} />），不得写成 X(p)：
  // 按函数直接调用会让页面的 hook 计入 App 的 hook 链，且是条件调用，一旦某页加了
  // useState/useEffect，切页就会报 "Rendered more hooks than during the previous render"。
  const renderContent = () => {
    const p = buildPageProps()
    if (nav === 'playlist') return <PlaylistPage {...p} />
    if (nav === 'downloads') return <DownloadsPage {...p} />
    if (nav === 'all') return <SearchPage {...p} />
    if (nav === 'settings') return <SettingsPage {...p} />
    if (nav === 'library') return <LibraryPage {...p} />
    if (nav === 'queue') return <QueuePage {...p} />
    if (nav === 'history') return <HistoryPage {...p} />
    if (nav === 'qq' || nav === 'lx' || nav === 'netease' || nav === 'qishui') return <SourcePage {...p} />
    return <AccountPage {...p} />
  }

  // ---------- 正在播放：全屏浮层 ----------
  // 它从播放条左端那圈轮廓鼓出来，收的时候再落回那条边——有来处，也有去处
  const stageOriginRef = useRef(null)
  const stageGeoRef = useRef(null)
  const sheetRef = useRef(null)
  const blobWrapRef = useRef(null)
  const blobRef = useRef(null)
  const rimRef = useRef(null)
  const sRimRef = useRef(null)
    const archRimRef = useRef(null)
  const shLobeRef = useRef(null)
  const shSheetRef = useRef(null)
  const [stageClosing, setStageClosing] = useState(false)
  const closeStageRef = useRef(() => {})
  const closeStage = () => {
    if (view !== 'stage' || stageClosing) return
    setStageClosing(true)
  }
  closeStageRef.current = closeStage
  // 退场动画放完再卸载；动画被系统关掉时也不至于卡住
  useEffect(() => {
    if (!stageClosing) return
    // 慢放调试（--stage-morph-out）时也跟着等，别把动画截断
    const slow = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--stage-morph-out'))
    const wait = Number.isFinite(slow) && slow > 0 ? slow * 1000 + 80 : 480
    const t = setTimeout(() => {
      setView('browse')
      setStageClosing(false)
    }, wait)
    return () => clearTimeout(t)
  }, [stageClosing])
  const renderStage = () => <StagePage {...buildPageProps()} />
  // 浮层不是"淡入一块面板"：是播放条这条胶囊自己的轮廓被从**左端圆头**拽出去。
  // 锚点取那个圆头的圆心 —— 它的上弧就是这条胶囊唯一的"角"，
  // 液体从这里被拉出去、抽细、拽断，断下来那块就是浮层的等比缩小版。
  // 封面自己完全不动：鼓包整块都在条的上沿之上，只贴着圆头那段弧。
  const toggleStage = () => {
    if (view === 'stage') { closeStage(); return }
    const bar = document.querySelector('.playerbar')
    const br = bar ? bar.getBoundingClientRect() : null
    const R = (bar && parseFloat(getComputedStyle(bar).borderTopLeftRadius)) || 38
    const bt = br ? br.top : window.innerHeight - 92
    const cx = br ? br.left + R : window.innerWidth / 2
    stageOriginRef.current = { '--stage-cx': `${cx}px`, '--stage-bt': `${bt}px` }
    stageGeoRef.current = {
      bl: br ? br.left : 0,
      bt,
      bw: br ? br.width : window.innerWidth,
      bh: br ? br.height : 76,
      R,
      cx,
      iw: window.innerWidth,
      ih: window.innerHeight,
    }
    setStageClosing(false)
    setView('stage')
  }
  // 逐帧算轮廓：条的一整圈边、鼓包那块料、水珠的裁切共用同一份几何，
  // 所以"鼓起来"的是条自己的边，而不是贴上去的另一个形状。
  // 退场不另写关键帧 —— 同一函数把 t 从 1 跑到 0，就是逐帧倒放。
  useLayoutEffect(() => {
    if (view !== 'stage') return
    const sheet = sheetRef.current
    const geo = stageGeoRef.current
    if (!sheet || !geo) return
    const root = getComputedStyle(document.documentElement)
    const cssDur = parseFloat(root.getPropertyValue(stageClosing ? '--stage-morph-out' : '--stage-morph'))
    const dur = Math.round((Number.isFinite(cssDur) && cssDur > 0 ? cssDur : (stageClosing ? STAGE_DUR.out : STAGE_DUR.in)) * 1000)
    const from = stageClosing ? 1 : 0
    const to = stageClosing ? 0 : 1
    const els = {
      sheet,
      blobWrap: blobWrapRef.current,
      blob: blobRef.current,
      rim: rimRef.current,
      sRim: sRimRef.current,
      archRim: archRimRef.current,
      shLobe: shLobeRef.current,
      shSheet: shSheetRef.current,
      content: sheet.querySelector('.stage'),
      // 鼓包那块料要跟着主题走：和浮层同一个 --surface
      tone: root.getPropertyValue('--surface').trim() || '255, 255, 255',
    }
    applyStageFrame(els, from, geo) // paint 之前先把首帧写进去，避免闪一下整屏

    /* —— 场引擎 A/B 接线（第一版：无背景纹理、strength=0）——
       独立全屏 canvas 叠在 path 版之上，opacity .45，唯一目的是判读"场能不能
       在这个真实尺度上长出颈、然后断"。任何异常只警告，绝不拖垮原转场。 */
    let field = null
    let fieldCanvas = null
    try {
      fieldCanvas = document.createElement('canvas')
      fieldCanvas.style.cssText =
        'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;opacity:.45'
      document.body.appendChild(fieldCanvas)
      field = createStageField(fieldCanvas)
      window.__stageGL = { on: true, field, canvas: fieldCanvas }
      /* 折射底图：整窗抓一次。抓到才有折射；抓不到（capturePage 的 UnknownVizError）
         就停在没有折射的料面上，形状那一套完全不受影响。 */
      if (window.electronAPI && window.electronAPI.captureStage) {
        ;(async () => {
          /* 底图只抓一次，之后缓存复用。
             抓之前把播放条藏掉两帧，底图里就没有条自己 ——
             泡和水珠里才不会映出封面（那正是"和封面扯上关系"的根源）。
             脏一次、闪一次，之后每次转场都干净，条也不用再消失。 */
          let img = window.__stageBgCache || null
          if (!img) {
          /* 底图必须含条内容：鼓包里的歌名、封面是从这张图里取出来放大的，
             藏掉条就等于连内容一起藏了 —— 那就又变成"另一块新玻璃"。 */
          /* 底图只留壁纸：抓之前把条藏起来，泡里就不会映出条自己的封面和歌名 */
          const pbCap = document.querySelector('.playerbar')
          if (pbCap) { pbCap.style.visibility = 'hidden'; window.__stageBarHidden = true }
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
          const url = await window.electronAPI.captureStage().catch(() => null)
          if (pbCap) { pbCap.style.visibility = ''; window.__stageBarHidden = false }
            if (!url) return
            img = new Image()
            img.src = url
            await img.decode()
            window.__stageBgCache = img
          }
          const ok = field.setBackground(img)
          window.__stageGL = { on: true, field, canvas: fieldCanvas, bg: ok }
        })()
      }
    } catch (err) {
      console.warn('[stageGL] disabled:', err)
      if (fieldCanvas && fieldCanvas.parentNode) fieldCanvas.parentNode.removeChild(fieldCanvas)
      fieldCanvas = null
      field = null
    }

    const smooth = (a, b, x) => {
      const u = Math.min(1, Math.max(0, (x - a) / (b - a)))
      return u * u * (3 - 2 * u)
    }
    /* ── 五段：鼓包 → 拉丝 → 断开 → 飞行 → 展开 ─────────────────
       来源是 v2 第 20s 那段 0.25× 慢放：工具栏底下鼓起一个包，包与容器之间
       拉出一条脖子，越拉越细直到破，剩下一颗玻璃水珠；水珠一边飞一边长大，
       到位置上再展开。这里把播放条上沿当"工具栏底边"，泡长在封面那一列。
       断开不靠透明度遮 —— 脖子的宽窄由场的融合自己算，细到极限自己破。 */
    const lerpv = (a, b, k) => a + (b - a) * k
    const frameOf = (tv) => {
      const W = window.innerWidth
      const H = window.innerHeight
      /* 鼓起点在条的上沿、中左段 —— 刻意避开封面那一列（bl+~50），
         否则泡看起来像"封面被提了起来"，会和封面扯上关系。 */
      const seedCX = geo.bl + 66
      const g1 = smooth(0.04, 0.20, tv)    // 根：条上沿长出一小块，只突出上半截
      const g2 = smooth(0.20, 0.40, tv)    // 头：从根上冒出来，只抬 16 —— 泡底正好贴在条顶
      const g3 = smooth(0.40, 0.46, tv)    // 定型：再抬一点就停住，为收腰留出静止段
      const g4 = smooth(0.62, 0.86, tv)    // 断开 + 飞行长大（推迟到收腰收完才起飞）
      const g5 = smooth(0.82, 1.0, tv)     // 展开铺满整页

      /* 头的起点就压在条的上沿（bt-10），不高高悬在上方：
         它一开始要埋在根的里面，两者才会融成"钟形"而不是"圆 + 圆"。
         之后靠上升拉长，腰自然在根与头之间被抽细 —— 断是抽到极细的结果，不是另做的切换。 */
      const headStartY = geo.bt - STAGE.HEAD_LIFT
      const gNeck = smooth(0.46, 0.66, tv) // 收腰段：头缓慢上升 + k 收紧，颈从宽变细
      /* 最后一层：铺满时中心必须走到 H*0.5。
         只到 H*0.40 的话，面板底边停在 0.885H，屏幕底露出约 85px 背景，
         四角圆角就变成"底部两个缺口 + 中间凹进去"。 */
      const cY = lerpv(lerpv(lerpv(lerpv(lerpv(headStartY, headStartY - 16, g2), headStartY - 26, g3), headStartY - 116, gNeck), H * 0.40, g4), H * 0.5, g5)
      const cX = lerpv(seedCX, W * 0.5, g4)
      /* 尺度是这一版的核心：头最宽 52，只有条高（76）的 0.7，条宽的 6%。
         上一版 150 宽、近百高，一鼓就把条吞了 —— 那就不是"条鼓起来"，是"另贴一块"。 */
      /* 尺度照你给的图：宽 138（条宽的 15%）、高 104，向上鼓出台沿以上约 100px。
         位置在条的最左端（bl+66），和你圈的那一处对齐。 */
      const bw0 = lerpv(lerpv(lerpv(6, 78, g1), 66, g2), 26, g3)
      const bh0 = lerpv(lerpv(lerpv(6, 92, g1), 90, g2), 82, g3)
      const pw = lerpv(lerpv(bw0, W * 0.40, g4), W, g5)
      const ph = lerpv(lerpv(bh0, H * 0.56, g4), H, g5)
      /* 根：中心压在上沿上，下半截由裁切线切掉，露出来的只有一半高。
         它存在的唯一意义是给头一个"从条里挤出来"的来源，断开后被切平、看不出来。 */
      const rootW = lerpv(lerpv(lerpv(50, 132, g1), 96, g2), 0, g4)
      const rootH = lerpv(lerpv(lerpv(24, 44, g1), 40, g2), 0, g4)
      const rootR = Math.min(rootW, rootH) * 0.5
      return {
        dpr: Math.min(window.devicePixelRatio || 1, 2),
        t: tv,
        tau: STAGE.TAU,      // 固定：两形状融合的等值线，抖动会让尺寸跟着呼吸
        /* σ 从 5 放到 13：σ 决定"两个形状还能隔多远才彻底分开"。
           5 的时候头离开根十几像素腰就没了，看上去是"断开"而不是"抽细"；
           13 能把腰拉到四十像素上下、还在慢慢收，那一段才是丝。 */
        sig: STAGE.SIG,
        /* 锚点整个埋在上沿以下 40px，被 seal 抹掉，所以看不见。
           它唯一的作用是留在场里拉住泡 —— 这是脖子的来源。 */
        /* 锚点缩到 r=10、埋在上沿以下 14px：被 seal 12~26 全抹掉，看不见；
           但它的场还在，泡离得越远腰越细 —— 那截腰就是脖子。 */
        /* 条本体重新进场 —— 鼓包和条是同一块料，底边才会无缝连成一片。
           这正是之前做过、又被"条不能被吞"那句话撤掉的那一版。 */
        bar: { x: geo.bl, y: geo.bt, w: geo.bw, h: geo.bh, r: geo.R },
        /* 圆角夹到半宽：泡才会长成视频里那颗竖长椭圆，
           而不是一块圆角方块；尺寸小于圆角时也不会算坏。 */
        panel: (() => { const el = sheetRef.current; const rr = (tv >= STAGE.PANEL_FROM_SHEET && el) ? el.getBoundingClientRect() : null; if (rr && rr.width > 120) { return { x: rr.left, y: rr.top, w: rr.width, h: rr.height, r: Math.min(26, Math.min(rr.width, rr.height) * 0.5) } } return { x: cX - pw * 0.5, y: cY - ph * 0.5, w: pw, h: ph, r: Math.min(lerpv(lerpv(34, 30, g2), 26, g5), Math.min(pw, ph) * 0.5) } })(),
        root: { x: seedCX - rootW * 0.5, y: geo.bt + 2 - rootH * 0.5, w: rootW, h: rootH, r: rootR },
        baseY: geo.bt,
        strength: 12,
        chroma: 0.12,
        /* k 是唯一驱动"鼓起→拉丝→断开"的量：
           44 = 与条完全融成一块（条的上沿被平滑抬起）；9 = 收出腰；→0 = 自己断。
           不再用透明度做渐显 —— 渐显就是"凭空出现"，这里改成形状从零长起来。 */
        /* k 只在最后那一段（0.40→0.50）收。
           提前收的话，头还没离开条就先断，腰根本没长出来 —— 刚才 0.40 帧就是这样：
           泡已经浮在条上方、中间没有丝，因为 k=26 < 两者间距 38。
           让 k 全程保持 44，等头抬到 100px 外才收，腰才有时间被拉细。 */
        /* 收腰单独占一段：0.46→0.66 头只缓慢上升、k 一路收到 0。
           头升得比 k 收得慢，泡才不是"整块变窄"，而是被拉出一条越来越细的颈。 */
        k: lerpv(STAGE.K_WELD, STAGE.K_GONE, gNeck),
        fade: 1,
      }
    }
    const paint = (tv) => {
      applyStageFrame(els, tv, geo)
      /* __stageGLOnly：判读模式。把 sheet 与 path 版那条条一起藏起来，
         GL 层拉满不透明 —— 只有让场独占画面，才看得出"口袋 / 颈 / 断"到底有没有。
         关掉就恢复 A/B 叠加。这个开关只影响可见性，不影响任何几何计算。 */
      if (fieldCanvas) {
        const only = import.meta.env.DEV && window.__stageGLOnly === true
        if (only) {
          /* 判读：只藏 sheet，不藏播放条 —— 要看的就是"泡到底有没有从条身上长出来"，
             条一藏掉就没有参照物了。 */
          fieldCanvas.style.opacity = '1'
          sheet.style.visibility = 'hidden'
        } else {
          /* 两段包夹。
             入场 0–0.10：GL 从透明浮现。这一小段里 GL 画的条与真实播放条位置完全重合，
             只是材质不同，硬切会看到条"白一下"，所以用 60ms 淡入抹掉。
             出场 0.86–1.00：GL 淡出、DOM 面板淡入，两者交叉。
             两个函数都按 t 取值，所以倒放（closing）时自动反向，不需要另写一套。 */
          /* 入场不再淡入：GL 一上来就必须不透明。
             因为抓底图时真实播放条会藏掉两帧，那段空窗要靠 GL 在同位置画的胶囊填住。 */
          const xf = smooth(0.86, 1.0, tv)
          fieldCanvas.style.opacity = String(1 - xf)
          sheet.style.opacity = String(xf)
          sheet.style.visibility = ''
          // 条在抓底图时被藏起来了，交回 DOM 的那一拍才让它回来
          if (xf >= 0.99 && window.__stageBarHidden) {
            const pbEl = document.querySelector('.playerbar')
            if (pbEl) pbEl.style.visibility = ''
            window.__stageBarHidden = false
          }
        }
      }
      if (field && (!window.__stageGL || window.__stageGL.on)) {
        try {
          const _t0 = performance.now()
          field.draw(frameOf(tv))
          if (import.meta.env.DEV) { const q = window.__stagePerf || (window.__stagePerf = { n: 0, sum: 0, max: 0 }); const dt = performance.now() - _t0; q.n++; q.sum += dt; if (dt > q.max) q.max = dt }
        } catch (err) {
          console.warn('[stageGL] draw failed, retrying:', err)
          const prev = window.__stageGL || {}
          window.__stageGL = { on: false, field, canvas: fieldCanvas, bg: prev.bg }
          setTimeout(() => { const cur = window.__stageGL || {}; if (!cur.on) window.__stageGL = { on: true, field, canvas: fieldCanvas, bg: cur.bg } }, 400)
        }
      }
    }
    if (import.meta.env.DEV) window.__stageFrameOf = frameOf
    // 探针钩子（仅 dev）：__stageT 钉住某一帧、__stagePaint 手动重画一帧，
    // 用来按时间点逐帧判读形状；打包版本里不存在
    /* 钉帧钩子必须同时写 __stageT。
       live 循环 1642 行是 `paint(pinned ? window.__stageT : 真实进度)`：
       只调 paint 不写 __stageT 的话，下一拍 rAF 立刻用真实进度覆盖，
       钉帧白钉 —— 0.86 之后形状差最大，破绽全在那儿。 */
    if (import.meta.env.DEV) window.__stagePaint = (t) => { window.__stageT = t; return paint(t) }
    const teardown = () => {
      if (import.meta.env.DEV) { delete window.__stagePaint; delete window.__stageFrameOf }
      delete window.__stageT
      if (window.__stageGL) delete window.__stageGL
      if (fieldCanvas && fieldCanvas.parentNode) fieldCanvas.parentNode.removeChild(fieldCanvas)
      fieldCanvas = null
      field = null
    }
    // 系统开启"减少动效"时不跑 rAF，直接落到终帧（此前只有 CSS 媒体查询，JS 驱动这条漏了）
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      paint(to)
      return teardown
    }
    let raf = 0
    let start = 0
    const step = (now) => {
      if (!start) start = now
      const k = Math.min(1, (now - start) / dur)
      const pinned = import.meta.env.DEV && typeof window.__stageT === 'number'
      paint(pinned ? window.__stageT : from + (to - from) * k)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      teardown()
    }
  }, [view, stageClosing])
  const stageOriginStyle = view === 'stage' ? stageOriginRef.current : undefined
  // 下划收起：滚轮累计 + 触摸下滑。歌词区自己滚，不参与收起
  const swipeY = useRef(null)
  const onStageWheel = (e) => {
    if (e.target.closest?.('.stage-lyrics')) return
    if (e.deltaY > 28) closeStage()
  }
  const onStageTouchStart = (e) => { swipeY.current = e.touches[0]?.clientY ?? null }
  const onStageTouchEnd = (e) => {
    const start = swipeY.current
    swipeY.current = null
    if (start == null) return
    const end = e.changedTouches[0]?.clientY ?? start
    if (end - start > 60) closeStage()
  }

  // v2：图标改用 ui/Icon.jsx 的线性 SVG（三元组第二项为图标名）
  // HIG 的"栏体最小化"在桌面改成弱化版：内容滚动时栏微微下压、亮度收敛，
  // 停稳 0.9s 回弹；不做隐藏，否则桌面侧栏会"消失"到没法用
  const [navLift, setNavLift] = useState(false)
  const navLiftTimer = useRef(0)
  useEffect(() => {
    const el = document.querySelector('.content')
    if (!el) return
    const onScroll = (e) => {
      const top = (e.target.scrollTop || 0)
      clearTimeout(navLiftTimer.current)
      if (top > 6) {
        setNavLift(true)
        navLiftTimer.current = setTimeout(() => setNavLift(false), 900)
      } else setNavLift(false)
    }
    // scroll 不冒泡：用捕获阶段接住内容区里任意一层滚动容器
    el.addEventListener('scroll', onScroll, true)
    return () => {
      el.removeEventListener('scroll', onScroll, true)
      clearTimeout(navLiftTimer.current)
    }
  }, [])

  /* 批 3.5：内容区切换的入场（M6 弹簧判据里的"可中断 + 同帧响应"）。
     不用 CSS transition/animation —— 它们抓不住当前屏幕值，连点两次会从头重放；
     这里用指数收敛：从当前值起算、目标恒为 0/1，任何一次新切换都能就地转向。
     位移 6px、透明度 .72→1，约 160ms 收敛。整页不会消失，只是"进来时有来处"。 */
  const pageContentRef = useRef(null)
  const pageAnim = useRef({ y: 0, o: 1, raf: 0 })
  const pageNavPrev = useRef(null)
  useEffect(() => {
    const el = pageContentRef.current
    if (!el) return
    if (pageNavPrev.current === null) { pageNavPrev.current = nav; return }
    if (pageNavPrev.current === nav) return
    pageNavPrev.current = nav
    const a = pageAnim.current
    cancelAnimationFrame(a.raf)
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      a.y = 0; a.o = 1
      el.style.transform = ''; el.style.opacity = ''; el.style.willChange = ''
      return
    }
    /* 上一轮已经收敛干净 → 注入起始值；否则沿用当前值继续收敛（就是"可中断"） */
    if (a.y < 0.5 && a.o > 0.99) { a.y = 6; a.o = 0.72 }
    el.style.willChange = 'transform, opacity'
    /* 固定 160ms 的 easeOutCubic：按"距起点的绝对时间"算进度，而不是逐帧衰减。
       逐帧衰减会被切换那一帧的长 dt 一次吃掉（实测 28ms 就到位，看不出来）。 */
    const startY = a.y
    const startO = a.o
    const t0 = performance.now()
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 160)
      const e = 1 - Math.pow(1 - p, 3)
      a.y = startY * (1 - e)
      a.o = startO + (1 - startO) * e
      if (p >= 1) {
        a.y = 0; a.o = 1
        el.style.transform = ''
        el.style.opacity = ''
        el.style.willChange = ''
        return
      }
      el.style.transform = `translate3d(0, ${a.y.toFixed(2)}px, 0)`
      el.style.opacity = a.o.toFixed(3)
      a.raf = requestAnimationFrame(step)
    }
    a.raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(a.raf)
  }, [nav])

  const NAV_GROUPS = [
    { label: '我的音乐', items: [['library', 'music', '本地曲库'], ['playlist', 'heart', '我的歌单'], ['queue', 'list', '播放队列'], ['history', 'clock', '最近播放'], ['downloads', 'download', '下载管理']] },
    { label: '在线音源', items: [['lx', 'snow', '落雪聚合'], ['qq', 'music', 'QQ 音乐'], ['netease', 'cloud', '网易云'], ['qishui', 'disc', '汽水音乐']] },
    { label: '', items: [['account', 'user', '账号'], ['settings', 'gear', '设置']] },
  ]

  return (
    <div className="app">
      {/* 液态玻璃：壁纸由 shader 画，玻璃面板采样同一函数做折射 */}
      <Wall dark={theme === 'dark'} />
      <div className="bg-texture" />

      <header className="titlebar">
        <div className="titlebar-brand"><span className="brand-star"><Icon name="sparkle" size={16} /></span><span>星星music</span></div>
        <div className="titlebar-controls">
          <button onClick={() => ElectronAPI()?.minimize?.()} title="最小化" aria-label="最小化">
            <svg viewBox="0 0 12 12"><line x1="2" y1="6" x2="10" y2="6" /></svg>
          </button>
          <button onClick={() => ElectronAPI()?.maximize?.()} title="最大化" aria-label="最大化">
            <svg viewBox="0 0 12 12"><rect x="2.5" y="2.5" width="7" height="7" rx="1" /></svg>
          </button>
          <button className="close" onClick={() => ElectronAPI()?.close?.()} title="关闭" aria-label="关闭">
            <svg viewBox="0 0 12 12"><line x1="2.5" y1="2.5" x2="9.5" y2="9.5" /><line x1="9.5" y1="2.5" x2="2.5" y2="9.5" /></svg>
          </button>
        </div>
      </header>

      <div className="body">
        <nav className={`side-nav${navLift ? ' is-lifted' : ''}`}>
          {/* 侧栏是功能层：扩散 12px + 折射，对应 regular glass 的两层材质。
              原先的 tint/tintAmt/dark 是死参数（Glass 从未接收），已删除。 */}
          <Glass diffuse={12} />
          <NavLiquid />
          {/* HIG：搜索作为栏里的一个条目，而不是横跨全页的一条 */}
          <form className={`global-search nav-search ${nav === 'all' && view === 'browse' ? 'search-active' : ''}`} onSubmit={handleGlobalSearch}>
            <svg className="gs-icon" viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="8.5" cy="8.5" r="5.5" />
              <line x1="12.6" y1="12.6" x2="17" y2="17" />
            </svg>
            <input ref={searchInputRef} value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索歌曲、歌手" aria-label="全局搜索" />
            {keyword && <button type="button" className="gs-clear" onClick={() => setKeyword('')} title="清空" aria-label="清空">
              <svg viewBox="0 0 12 12"><line x1="2.5" y1="2.5" x2="9.5" y2="9.5" /><line x1="9.5" y1="2.5" x2="2.5" y2="9.5" /></svg>
            </button>}
            <button type="submit" className="gs-submit" disabled={searching} title="搜索" aria-label="搜索">
              <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><line x1="12.6" y1="12.6" x2="17" y2="17" /></svg>
            </button>
          </form>
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.label || 'misc'} role="group" aria-label={group.label || '账号与设置'}>
              {group.label && <span className="nav-group-label" aria-hidden="true">{group.label}</span>}
              {group.items.map(([key, icon, label]) => {
                /* 浮层（正在播放）是从某一页点开来的，那一步不该把那一页的选中态抹掉 ——
                   否则侧栏的实心图标会退回线框、胶囊也跟着没选中项（看起来就是"点封面就没了"）。
                   view 是 'stage' 时仍按 nav 保留这一项 */
                const on = nav === key && (view === 'browse' || view === 'stage')
                return (
                  <button
                    key={key}
                    className={`nav-item ${on ? 'active' : ''}`}
                    onClick={() => selectNav(key)}
                    title={label}
                    aria-label={label}
                    /* 批 6：侧栏两处落点。
                       「播放队列」= 直接入队；「我的歌单」= 松手弹出歌单选择器（不猜用户要加进哪一个）。
                       其余导航项不接拖拽：拖错了只当一次普通点击，不会把歌塞进看不见的地方。 */
                    {...(key === 'queue' ? {
                      onDragEnter: (e) => { if (dragTrackRef.current) e.currentTarget.classList.add('drop-on') },
                      onDragOver: (e) => { if (!dragTrackRef.current) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy' },
                      onDragLeave: (e) => { e.currentTarget.classList.remove('drop-on') },
                      onDrop: (e) => {
                        e.preventDefault()
                        const el = e.currentTarget
                        el.classList.remove('drop-on')
                        const added = dropOnQueue?.() || 0
                        if (added) setToast({ text: `已加入队列 ${added} 首` })
                      },
                    } : key === 'playlist' ? {
                      onDragEnter: (e) => { if (dragTrackRef.current) e.currentTarget.classList.add('drop-on') },
                      onDragOver: (e) => { if (!dragTrackRef.current) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy' },
                      onDragLeave: (e) => { e.currentTarget.classList.remove('drop-on') },
                      onDrop: (e) => {
                        e.preventDefault()
                        e.currentTarget.classList.remove('drop-on')
                        const tr = dragTrackRef.current
                        dragTrackRef.current = null
                        dragIndexRef.current = null
                        // 还没有歌单时别弹空选择器：直接引导去建一个
                        if (tr) { if (myPlaylists.length) setAddToPlaylistFor([tr]); else setToast({ text: '还没有歌单，先到「我的歌单」新建一个' }) }
                      },
                    } : {})}
                  >
                    <span className="nav-icon"><Icon name={icon} size={18} filled={on} /></span><span className="nav-label">{label}</span>
                    {key === 'qq' && statuses.qq.loggedIn && <span className="nav-dot" />}
                    {key === 'netease' && statuses.netease.loggedIn && <span className="nav-dot" />}
                    {key === 'qishui' && statuses.qishui.loggedIn && <span className="nav-dot" />}
                  </button>
                )
              })}
            </div>
          ))}
          {/* 状态区只在有 toast / 播放错误时出现；快捷键说明留在「快捷键」页，不再常驻占高 */}
          {(toast || playErr) && (
            <div className="nav-foot">
              {toast
                ? <span className="nav-toast">{toast.text}{toast.action && <button className="nav-toast-act" onClick={toast.action.onClick}>{toast.action.label}</button>}</span>
                : <span className="nav-err">{playErr}<button className="nav-retry" onClick={retryPlay}>重试</button></span>}
            </div>
          )}
        </nav>

        <main className="content" ref={pageContentRef}>
          {renderContent()}
        </main>
      </div>

      {/* 影：鼓包与种子各一只。浅色壁纸上"它浮起来了"全靠这一层 */}
      {view === 'stage' && (
        <svg className="stage-shadow" style={stageOriginStyle} aria-hidden="true">
          <path ref={shLobeRef} className="sh-lobe" d="" />
          <path ref={shSheetRef} className="sh-sheet" d="" />
        </svg>
      )}
      {/* 播放详情：条的轮廓被拽出去、抽细、拽断，断下来那块长成整屏；点封面/收起/Esc/下划收起 */}
      {view === 'stage' && (
        <div className="stage-blob" style={stageOriginStyle} ref={blobWrapRef} aria-hidden="true">
          {/* 和浮层_同一块料_：鼓起来的那块就是面板的材料被挤出来 */}
          <div className="stage-blob-body" ref={blobRef} />
        </div>
      )}
      {view === 'stage' && (
        <svg className="stage-bar-rim" style={stageOriginStyle} aria-hidden="true">
          {/* 条的一整圈边：圆头上弧那段改道成鼓包，边线和形状是同一条路径 */}
          <path ref={rimRef} d="" />
          {/* 鼓出来那段再压一道更亮的边：玻璃只有"边"最亮 */}
          <path ref={archRimRef} d="" className="stage-arch-rim" />
          {/* 种子自己的边：断开后它带一条，长大时淡掉 */}
          <path ref={sRimRef} d="" className="stage-drop-rim" />
        </svg>
      )}
      {view === 'stage' && (
        <div className={`stage-sheet${stageClosing ? ' is-closing' : ''}`} role="dialog" aria-modal="true" aria-label="正在播放"
          ref={sheetRef}
          style={stageOriginStyle}
          onWheel={onStageWheel}
          onTouchStart={onStageTouchStart} onTouchEnd={onStageTouchEnd}>
          {renderStage()}
        </div>
      )}

      {/* 播放条 v3：左 封面加两行文本，中 走带按钮，右 音量与工具按钮，进度线钉在条底 */}
      <footer className="playerbar">
        {/* 播放条同为功能层：扩散 9px（条体较矮，比侧栏更轻）+ 折射。
            死参数 tint/tintAmt/dark 一并删除。 */}
        <Glass diffuse={9} />
        <div className="bar-info" onClick={() => current && toggleStage()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              // 拦在这里，别让同一次按键再冒泡到全局快捷键（否则会同时切播放态）
              e.stopPropagation()
              if (current) toggleStage()
            }
          }}
          tabIndex={current ? 0 : -1} role="button" aria-label={view === 'stage' ? '收起正在播放' : '打开正在播放'}
          title={current ? `${view === 'stage' ? '收起' : '打开'}正在播放${nextUp?.track ? ' · 下一首：' + nextUp.track.title : ''}` : '还没有播放任何歌曲'}>
          {meta.image
            ? <img className="bar-cover" src={meta.image} alt="" onError={onImgError} />
            : <span className="bar-cover bar-cover-ph"><Icon name="music" size={18} /></span>}
          <div className="bar-text">
            {/* N16-25：取流中徽标独立于标题，避免标题省略号把它一起截断 */}
            <div className="bar-title-row">
              <span className="bar-title">{meta.title}</span>
              {isBuffering && <span className="bar-buffering" title="正在获取播放地址与缓冲">取流中…</span>}
            </div>
            <div className="bar-artist">{meta.artist}</div>
          </div>
        </div>
        <div className="bar-center">
          <div className="controls">
            <button onClick={prevTrack} title="上一曲（←）" aria-label="上一曲"><Icon name="prev" size={24} /></button>
            <button className="play-btn" onClick={togglePlay} title="播放/暂停（空格）" aria-label={isPlaying ? '暂停' : '播放'}><Icon name={isPlaying ? 'pause' : 'play'} size={26} /></button>
            <button onClick={() => nextTrack()} title="下一曲（→）" aria-label="下一曲"><Icon name="next" size={24} /></button>
          </div>
          <div className={`bar-progress ${!duration ? 'no-duration' : ''}`}>
            <ProgressBar duration={duration} seekingRef={seekingRef} onSeek={seek} />
          </div>
        </div>
        <div className="bar-tools">
          {/* M7 分组：播放模式属于"设置类"而不是"走带"。它跟着右侧工具组走，
              不再钉在播放键左边把整组带偏 20 多像素。 */}
          <button className={`bar-icon-btn ${playMode !== 'order' ? 'on' : ''}`} onClick={() => setPlayMode(PLAY_MODES[playMode].next)}
            title={`${PLAY_MODES[playMode].label}（点击切换）`} aria-label={`播放模式：${PLAY_MODES[playMode].label}`}><Icon name={PLAY_MODES[playMode].icon} size={18} /></button>
          <div className="bar-volume">
            <button onClick={() => setMuted((v) => !v)} title="静音" aria-label={muted ? '取消静音' : '静音'}><Icon name={muted || volume === 0 ? 'volumeMute' : volume < 0.5 ? 'volumeLow' : 'volumeHigh'} size={17} /></button>
            <LiquidSlider
              className="bar-vol"
              value={muted ? 0 : volume}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => { setVolume(v); setMuted(false) }}
              ariaLabel="音量"
              ariaValueText={`${Math.round((muted ? 0 : volume) * 100)}%`}
            />
            {/* 滑杆两端各给一个图标：左端跟着实际音量走，右端是固定的"大"。iOS 的音量条就是这么读的，
                没有两端锚点，一条细轨在玻璃上会读成"装饰线"。 */}
            <Icon name="volumeHigh" size={14} className="vol-tail" />
          </div>
          {/* 歌词时间校准从浮层搬到这里：− 0.0s +（点一下 ±0.5s，非 0 时右侧出现 ↺ 重置）
              常驻在条上，不用先进浮层才能调 */}
          <div className={`bar-calib ${lyricOffset !== 0 ? 'dirty' : ''}`}
            title="歌词时间校准：负数=让歌词提前，正数=让歌词延后（每下 0.5s）">
            <button title="歌词提前 0.5 秒" aria-label="歌词提前" onClick={() => setLyricOffset((v) => Math.round((v - 0.5) * 10) / 10)}>−</button>
            <span className="val">{lyricOffset > 0 ? '+' : ''}{lyricOffset.toFixed(1)}s</span>
            <button title="歌词延后 0.5 秒" aria-label="歌词延后" onClick={() => setLyricOffset((v) => Math.round((v + 0.5) * 10) / 10)}>+</button>
            <button className="reset" title="重置偏移" aria-label="重置偏移" onClick={() => setLyricOffset(0)}>↺</button>
          </div>
          <span className="bar-div" aria-hidden="true" />
          <button className={`bar-icon-btn ${desktopLyrics ? 'on' : ''}`} onClick={() => {
            const api = ElectronAPI()
            if (desktopLyrics) { api?.desktopLyricsClose?.(); setDesktopLyrics(false) }
            else { api?.desktopLyricsOpen?.(); setDesktopLyrics(true) }
          }} title={desktopLyrics ? '关闭桌面歌词' : '开启桌面歌词'} aria-label="桌面歌词"><Icon name="lyrics" size={18} /></button>
          <button ref={psBtnRef} className={`bar-icon-btn ${showPlayerSettings ? 'on' : ''}`} onClick={() => (showPlayerSettings ? closePlayerSettings() : openPlayerSettings())} title="播放设置（倍速 / 睡眠定时 / 均衡器）" aria-label="播放设置"><Icon name="settings" size={18} /></button>
        </div>
        <span className="sr-only" role="status" aria-live="polite">{volHint}</span>
      </footer>

      {showLogin && (
        <div className="modal-mask" onClick={closeLogin}>
          <div ref={loginRef} className="login-modal" tabIndex={-1} role="dialog" aria-modal="true" aria-label="扫码登录" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>扫码登录 {PLATFORM[loginPlatform].name}</h3>
              <button className="modal-close" onClick={closeLogin} aria-label="关闭登录窗口">×</button>
            </div>
            <div className="qr-area">
              {qrimg ? <img src={qrimg} alt="登录二维码" className="qr-img" /> : <div className="qr-placeholder">{qrStatus === 'loading' ? '获取中…' : '—'}</div>}
              {(qrStatus === 'expired' || qrStatus === 'error') && (
                <div className="qr-overlay">
                  <span>{qrMsg}</span>
                  <button onClick={() => startLogin(loginPlatform, loginPlatform === 'qq' ? 'qq' : undefined)}>重新获取</button>
                </div>
              )}
              {qrStatus === 'success' && <div className="qr-overlay success"><span>✓ 登录成功</span></div>}
            </div>
            <div className={`qr-hint ${qrStatus}`}>
              <span className="qr-status-dot" />
              {qrStatus === 'scanned' ? '已扫码，请在手机上确认' :
               qrStatus === 'success' ? '登录成功' :
               qrStatus === 'expired' || qrStatus === 'error' ? qrMsg :
               // 一行到底：弹层内宽 259，这句在"特大"字号下也放得下
               `${PLATFORM[loginPlatform].scanApp} 扫码，手机上确认登录`}
            </div>
            <div className="login-switch">
              <span className="login-switch-label">切换平台</span>
              <SegLiquid
                value={loginPlatform}
                onChange={(p) => { if (p !== loginPlatform) startLogin(p) }}
                items={[['qq', PLATFORM.qq.name], ['netease', PLATFORM.netease.name], ['qishui', PLATFORM.qishui.name]]}
              />
            </div>
          </div>
        </div>
      )}

      {/* U15：播放设置弹层——倍速 / 睡眠定时 / 均衡器 */}
      {showPlayerSettings && (
        <>
          <div className="ctx-mask" onClick={closePlayerSettings} />
          {/* 鼓包那块料：条自己的那层薄膜，被 clip 成口袋的形状（和封面页那边同一套） */}
          <div className="ps-blob" ref={psBlobRef} aria-hidden="true">
            <div className="ps-blob-body" ref={psBlobBodyRef} />
          </div>
          {/* 条的一整圈边 + 水珠自己的边，都由 SVG 描出来；口袋那段就是条轮廓的一段 */}
          <svg className="ps-rim" aria-hidden="true">
            <path ref={psRimBaseRef} d="" />
            <path ref={psRimRef} d="" />
            <path ref={psDropRef} d="" className="ps-drop-rim" />
          </svg>
          <div ref={psPopRef} className="player-settings-pop" tabIndex={-1}>
            <div className="ps-inner">
            {/* N16-08：补标题与关闭按钮，弹层可自主关闭，不再只能点遮罩 */}
            <div className="ps-head">
              <h3>播放设置</h3>
              <button className="modal-close" onClick={closePlayerSettings} aria-label="关闭播放设置">×</button>
            </div>
            <div className="ps-row">
              <span className="ps-label">播放速度</span>
              <SegLiquid
                value={playbackRate}
                onChange={setPlaybackRate}
                items={[[0.5, '0.5×'], [0.75, '0.75×'], [1, '1×'], [1.25, '1.25×'], [1.5, '1.5×'], [2, '2×']]}
              />
            </div>
            <div className="ps-row">
              <span className="ps-label">睡眠定时</span>
              <SegLiquid
                value={sleepMinutes}
                onChange={setSleepMinutes}
                items={[[0, '关闭'], [15, '15分'], [30, '30分'], [45, '45分'], [60, '60分']]}
              />
              {sleepMinutes > 0 && <span className="ps-hint">剩余 {Math.floor(sleepLeft / 60)}:{String(sleepLeft % 60).padStart(2, '0')}</span>}
            </div>
            <div className="ps-row ps-eq">
              <span className="ps-label">均衡器</span>
              <button className={`ps-eq-switch ${eqOn ? 'on' : ''}`} onClick={toggleEq}>{eqOn ? '已开启' : '关闭'}</button>
              {(['low', 'mid', 'high']).map((band) => (
                <label key={band} className="ps-eq-band">
                  <span>{band === 'low' ? '低音' : band === 'mid' ? '中音' : '高音'}</span>
                  {/* 均衡器三条也是滑杆：和进度/音量同一套自绘件，
                      否则弹层里会出现三种不同的滑块（原生小圆点 + 两条自绘）。 */}
                  <LiquidSlider
                    className="ps-eq-slider"
                    value={eqBands[band]}
                    min={-12}
                    max={12}
                    step={1}
                    onChange={(v) => setEqGain(band, v)}
                    ariaLabel={`${band === 'low' ? '低音' : band === 'mid' ? '中音' : '高音'}增益`}
                    ariaValueText={`${eqBands[band] > 0 ? '+' : ''}${eqBands[band]} dB`}
                  />
                  <b>{eqBands[band] > 0 ? '+' : ''}{eqBands[band]}</b>
                </label>
              ))}
              <span className="ps-hint">均衡器仅对本地音乐生效；在线音源跨域无法安全接入。</span>
            </div>
            <div className="ps-row">
              <span className="ps-label">关闭窗口</span>
              <SegLiquid
                value={closeAction}
                onChange={changeCloseAction}
                items={[['quit', '直接退出'], ['tray', '收进托盘继续播放']]}
              />
            </div>
            <div className="ps-row">
              <span className="ps-label">外观主题</span>
              <SegLiquid
                value={theme}
                onChange={changeTheme}
                items={[['light', '浅色'], ['dark', '深色']]}
              />
            </div>
            <div className="ps-row">
              <span className="ps-label">字号</span>
              <SegLiquid
                value={Math.round(fontScale * 100) / 100}
                onChange={changeFontScale}
                items={FONT_STEPS}
              />
            </div>
            </div>
          </div>
        </>
      )}

      {/* P2-09：快捷键说明弹层 */}
      {showShortcuts && (
        <div className="modal-mask" onClick={() => setShowShortcuts(false)}>
          <div ref={shortcutsRef} className="login-modal shortcuts-modal" tabIndex={-1} role="dialog" aria-modal="true" aria-label="快捷键说明" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>快捷键说明</h3>
              <button className="modal-close" onClick={() => setShowShortcuts(false)} aria-label="关闭快捷键说明">×</button>
            </div>
            <div className="shortcuts-list">
              {[
                ['空格', '播放 / 暂停'],
                ['←', '上一曲'],
                ['→', '下一曲'],
                ['↑', '音量 +5%（自动解除静音）'],
                ['↓', '音量 −5%'],
                ['M', '静音 / 取消静音'],
                ['Shift + ←/→', '快退 / 快进 5 秒'],
                ['1–9', '跳到 10%–90% 进度'],
                ['/', '聚焦搜索框'],
                ['Ctrl + F', '聚焦搜索框（同 /）'],
                ['Ctrl + ,', '打开设置'],
                ['?', '打开 / 关闭这份说明'],
                ['Esc', '关闭当前浮层（菜单 / 弹窗）'],
              ].map(([key, desc]) => (
                <div className="shortcut-row" key={key}>
                  <kbd>{key}</kbd><span>{desc}</span>
                </div>
              ))}
            </div>
            <p className="shortcuts-foot">输入框聚焦时快捷键不生效；Esc 始终可关浮层。键盘媒体键与系统「正在播放」浮层同样支持播放控制。</p>
          </div>
        </div>
      )}

      {/* P2-13：换歌词弹层——手动搜索歌词 / 加载本地 .lrc */}
      {showLyricDialog && (
        <div className="modal-mask" onClick={() => setShowLyricDialog(false)}>
          <div ref={lyricDialogRef} className="login-modal lyric-modal" tabIndex={-1} role="dialog" aria-modal="true" aria-label="换歌词" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>换歌词</h3>
              <button className="modal-close" onClick={() => setShowLyricDialog(false)} aria-label="关闭换歌词">×</button>
            </div>
            <div className="lyric-search-row">
              <input className="pl-name-input" value={lyricSearchKw} onChange={(e) => setLyricSearchKw(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') searchLyricCandidates() }} placeholder="歌名 / 歌手" aria-label="搜索歌词" />
              <button className="soft-btn primary" onClick={searchLyricCandidates} disabled={lyricSearching}>{lyricSearching ? '搜索中…' : '搜索'}</button>
            </div>
            <button className="soft-btn lyric-local-btn" onClick={loadLocalLyric}>⇪ 加载本地 .lrc 文件</button>
            {lyricMsg && <p className="lyric-msg">{lyricMsg}</p>}
            {lyricCandidates.length > 0 && (
              <div className="lyric-cand-list">
                {lyricCandidates.map((c, i) => (
                  <button key={(c.mid || c.key || i) + c.__source} className="lyric-cand" onClick={() => applyLyricCandidate(c)}>
                    <span className="lyric-cand-title">{c.title}</span>
                    <span className="lyric-cand-sub">{c.artist || '未知歌手'} · {SOURCE_NAME[c.__source] || c.__source}</span>
                  </button>
                ))}
              </div>
            )}
            {lyricOverride && <button className="soft-btn lyric-reset" onClick={resetLyricOverride}>↺ 恢复自动匹配歌词</button>}
          </div>
        </div>
      )}

      {/* 歌单命名弹层：新建 / 改名 */}
      {playlistDialog && (
        <div className="modal-mask" onClick={() => setPlaylistDialog(null)}>
          <div className="login-modal pl-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{playlistDialog.mode === 'create' ? '新建歌单' : '歌单改名'}</h3>
              <button className="modal-close" onClick={() => setPlaylistDialog(null)}>×</button>
            </div>
            <div className="pl-dialog-body">
              <input className="pl-name-input" autoFocus maxLength={40} placeholder="给歌单起个名字"
                value={playlistName} onChange={(e) => setPlaylistName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (playlistDialog.mode === 'create') createPlaylist(playlistName)
                    else renamePlaylist(playlistDialog.id, playlistName)
                    setPlaylistDialog(null)
                  }
                }} />
              <div className="pl-dialog-actions">
                <button className="soft-btn" onClick={() => setPlaylistDialog(null)}>取消</button>
                <button className="soft-btn primary" onClick={() => {
                  if (playlistDialog.mode === 'create') createPlaylist(playlistName)
                  else renamePlaylist(playlistDialog.id, playlistName)
                  setPlaylistDialog(null)
                }}>确定</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 加入歌单弹层：选择一个自建歌单 */}
      {addToPlaylistFor && (
        <div className="modal-mask" onClick={() => setAddToPlaylistFor(null)}>
          <div className="login-modal pl-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>加入歌单</h3>
              <button className="modal-close" onClick={() => setAddToPlaylistFor(null)}>×</button>
            </div>
            <div className="pl-dialog-body">
              {myPlaylists.length === 0
                ? <div className="pl-empty">还没有歌单，请先到「我的歌单」新建一个</div>
                : <div className="pl-pick-list">{myPlaylists.map((p) => (
                    <button key={p.id} className="pl-pick" onClick={() => {
                      addTracksToPlaylist(p.id, addToPlaylistFor)
                      setAddToPlaylistFor(null)
                    }}>
                      <span>{p.name}</span><span className="pl-pick-count">{p.tracks.length} 首</span>
                    </button>
                  ))}</div>}
              <div className="pl-dialog-actions">
                <button className="soft-btn" onClick={() => setAddToPlaylistFor(null)}>取消</button>
                <button className="soft-btn primary" onClick={() => {
                  setPlaylistDialog({ mode: 'create' }); setPlaylistName('')
                  // 新建后无法立即加入（id 未生成），提示用户建好后再右键加入
                  setAddToPlaylistFor(null)
                }}>＋ 新建歌单</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* U1/U12：歌曲右键菜单——下一首播放 / 加入队尾 / 查看详情 / 移出队列 */}
      {ctxMenu && (
        <>
          <div className="ctx-mask" onClick={() => setCtxMenu(null)} onContextMenu={(e) => { e.preventDefault(); setCtxMenu(null) }} />
          <div className="ctx-menu" style={{ left: Math.min(ctxMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 1000) - 190), top: Math.min(ctxMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 700) - 280) }}
            onClick={() => setCtxMenu(null)}>
            <button onClick={() => onTrackPlay(ctxMenu.listId, ctxMenu.index)}><Icon name="play" size={14} />立即播放</button>
            <button onClick={() => playNext(ctxMenu.track)}><Icon name="next" size={14} />下一首播放</button>
            <button onClick={() => enqueueTracks([ctxMenu.track])}><Icon name="plus" size={14} />加入队尾</button>
            <button onClick={() => { setAddToPlaylistFor([ctxMenu.track]); setCtxMenu(null) }}><Icon name="heart" size={14} />加入歌单</button>
            <button onClick={() => playThenStage(ctxMenu.track, ctxMenu.index, ctxMenu.listId)}><Icon name="info" size={14} />查看歌曲详情</button>
            {ctxMenu.track?.source !== 'local' && <button disabled={downloading === ctxMenu.track?.key} onClick={() => downloadTrack(ctxMenu.track)}><Icon name="download" size={14} />{downloading === ctxMenu.track?.key ? '下载中…' : '下载到本地'}</button>}
            {ctxMenu.listId === 'queue' && <button className="danger" onClick={() => removeFromQueue(ctxMenu.index)}><Icon name="trash" size={14} />从队列移除</button>}
          </div>
        </>
      )}

      {/* N-P1-01：key 随 EQ 拆线递增，React 卸载旧元素挂载全新元素，彻底解除 Web Audio 接管 */}
      <audio key={audioEpoch} ref={audioRef} preload="metadata" />
    </div>
  )
}






