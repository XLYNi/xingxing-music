import { useLayoutEffect, useRef, useState, useCallback } from 'react'
import { psGeom, psPouchRoom, PS_DUR } from '../ui/psMorph.js'
import { installPsDevHooks } from '../ui/psDevHooks.js'

/**
 * 播放设置弹层的液滴形变（贴条沿鼓起 → 收腰出丝 → 断丝 → 原地长大）。
 * 纯测量与样式编排，与播放状态无关：入场用 useLayoutEffect 量好几何后
 * 逐帧写 clip-path；关闭走 closePlayerSettings，先倒放形状再 setState 卸载，
 * 避免退场结束后面板跳一下。
 */
/** @typedef {{ w: number, pl: number, pr: number, W: number }} SideMetrics */
/** @typedef {{ x: number, y: number }} Pt */
/** @typedef {{ x: number, y: number, w: number, h: number }} Box */
/** @typedef {{ x: number, y: number, w: number, h: number, r: number }} Rect */
/** @typedef {{ bl: number, bt: number, bw: number, bh: number, R: number, bx: number, PR: Rect, offPouch: Pt, offDrop: Pt }} Morph */
/** @typedef {{ PW: number, PH: number, W: number, ext: number, pouchBox?: Box, m: Morph | null }} PsGeo */
/** @param {import('react').RefObject<HTMLElement | null>} playerBarRef */
export default function usePlayerSettingsMorph(playerBarRef) {
  const [showPlayerSettings, setShowPlayerSettings] = useState(false) // 播放设置弹层
  const psClosingRef = useRef(false)
  const psPendingOpenRef = useRef(false)
  const openPlayerSettings = () => {
    // 退场动画还没结束时再次点开，旧退场回调会在稍后 setShow(false)，把刚打开的面板一起卸掉。这里只登记“关完再开”，不在退场途中切 true。
    if (psClosingRef.current) {
      psPendingOpenRef.current = true
      return
    }
    setShowPlayerSettings(true)
  }

  /** @type {import('react').RefObject<HTMLButtonElement | null>} */
  const psBtnRef = useRef(null)
  /** @type {import('react').RefObject<HTMLDivElement | null>} */
  const psPopRef = useRef(null)
  /** @type {import('react').RefObject<HTMLDivElement | null>} */
  const psBlobRef = useRef(null)
  /** @type {import('react').RefObject<HTMLDivElement | null>} */
  const psBlobBodyRef = useRef(null)
  /** @type {import('react').RefObject<SVGPathElement | null>} */
  const psRimRef = useRef(null)
  /** @type {import('react').RefObject<SVGPathElement | null>} */
  const psRimBaseRef = useRef(null)
  /** @type {import('react').RefObject<SVGPathElement | null>} */
  const psDropRef = useRef(null)
  const psRafRef = useRef(0)
  const psGeoRef = useRef(/** @type {PsGeo} */ ({ PW: 0, PH: 0, ext: 0, W: 0, m: null }))
  const psPadRef = useRef(0)
  /** @type {import('react').MutableRefObject<SideMetrics | null>} */
  const psSideRef = useRef(null)
  /*
   * 动画期间把盒子重新铺成一张"整条播放条宽、一直伸到条沿"的画布：- 竖向：面板静止在整页正中（top:50%），所以盒子要改成贴底 12 起算、
   * padding-bottom 补上 (面板底距窗底 − 12)，内容位置一动不动；- 横向：width 380→920、左右各补 (920−380)/2，内容仍是 380 宽、仍居中 ——
   * 只有把作画空间撑到条宽，口袋才能落在最右边那颗设置钮的正上方。原始值只记一次 —— 反复调用（钉帧 / 重开）不能叠着加，否则盒子会被撑爆。
   */
  /** @type {import('react').MutableRefObject<HTMLElement | null>} */
  const psBarRef = useRef(null)
  /** @type {(el: HTMLElement) => void} */
  const psBoxOn = useCallback(
    (el) => {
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
      /* 播放条的内描边让位给 SVG，否则口袋底部会出现一道条自身的边。
         播放条 ref 由 App 注入，不依赖 .playerbar 全局查询。 */
      if (!psBarRef.current) psBarRef.current = playerBarRef?.current || null
      if (psBarRef.current) psBarRef.current.classList.add('ps-morphing')
      const s = psSideRef.current
      if (!s) return
      const grow = Math.max(0, (s.W - s.w) / 2)
      el.style.top = 'auto'
      el.style.transform = 'translateX(-50%)'
      el.style.bottom = '12px'
      el.style.paddingBottom = `${psPadRef.current + (psGeoRef.current.ext || 0)}px`
      el.style.width = `${s.W}px`
      el.style.paddingLeft = `${s.pl + grow}px`
      el.style.paddingRight = `${s.pr + grow}px`
    },
    [playerBarRef],
  )
  /*
   * keepSide：退场时不要丢测量结果。入场结束后 psBoxOff 会把 psSideRef 清空；等到退场再 psBoxOn 时就得重新用
   * getComputedStyle/offsetWidth 量一次，这次强制布局会让浏览器把「盒子已经撑到
   * 920 宽、clipPath 还没写」的中间态提交上去 —— 屏幕上就是整块 920 宽的白板闪
   * 一下（关闭播放设置时能看到）。退场沿用入场那份原始值，撑开与写 clip 落在同一
   * 次样式重算里，中间态就不存在。
   */
  /** @type {(el: HTMLElement, keepSide?: boolean) => void} */
  const psBoxOff = useCallback((el, keepSide = false) => {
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
    const inner = /** @type {HTMLElement | null} */ (el.querySelector('.ps-inner'))
    if (inner) {
      inner.style.transform = ''
      inner.style.filter = ''
      inner.style.opacity = ''
    }
    if (psBlobBodyRef.current) psBlobBodyRef.current.style.clipPath = 'inset(0 100% 100% 0)'
    if (psRimRef.current) psRimRef.current.setAttribute('d', '')
    if (psRimBaseRef.current) {
      psRimBaseRef.current.setAttribute('d', '')
      psRimBaseRef.current.removeAttribute('stroke-dasharray')
    }
    if (psDropRef.current) {
      psDropRef.current.setAttribute('d', '')
      psDropRef.current.style.opacity = '0'
    }
  }, [])
  /*
   * 退场收尾专用：只收口袋 / 丝 / 条上的 class，**不动面板本身的视觉样式**。退场最后一帧（t=0）面板的 clip-path 已经是 inset(0 100% 100% 0)，即整块裁掉、
   * 什么都看不见；而 psBoxOff 会清掉 clip-path、把 width/top/padding 复位、还原
   * .ps-inner 的 opacity —— 等于把一块 380×436 的整面板重新画出来。setState 触发的
   * 卸载要等下一次提交，两者之间那一帧就是用户看到的"退场结束后跳一下"。这里让面板保持不可见形态直到被 React 摘掉，中间态就不存在了。
   */
  const psFinish = () => {
    if (psBlobBodyRef.current) psBlobBodyRef.current.style.clipPath = 'inset(0 100% 100% 0)'
    if (psRimRef.current) psRimRef.current.setAttribute('d', '')
    if (psRimBaseRef.current) {
      psRimBaseRef.current.setAttribute('d', '')
      psRimBaseRef.current.removeAttribute('stroke-dasharray')
    }
    if (psDropRef.current) {
      psDropRef.current.setAttribute('d', '')
      psDropRef.current.style.opacity = '0'
    }
    if (psBarRef.current) psBarRef.current.classList.remove('ps-morphing')
    psBarRef.current = null
    psPadRef.current = 0
    psSideRef.current = null
  }
  /** @type {(el: HTMLElement) => PsGeo} */
  const psMeasure = useCallback(
    (el) => {
      const H = window.innerHeight
      const bar = playerBarRef?.current
      const btn = psBtnRef.current
      // 几何只来自真实元素。缺播放条或触发钮时返回 null，调用方跳过动画，
      // 避免用固定兜底尺寸把口袋画到错误位置。
      if (!bar || !btn) return { PW: 0, PH: 0, ext: 0, W: 0, m: null }
      psBarRef.current = bar
      const br = bar.getBoundingClientRect()
      const R = parseFloat(getComputedStyle(bar).borderTopLeftRadius) || 38
      const pr = el.getBoundingClientRect() // 静止态面板（整页正中）
      const PR = {
        x: pr.left,
        y: pr.top,
        w: pr.width,
        h: pr.height,
        r: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 28,
      }
      const brc = btn.getBoundingClientRect()
      const bx = brc.left + brc.width / 2
      /* 盒子（动画期间）= 条那么宽、贴底 12；它的原点用来把绝对路径换算成 clip 坐标 */
      const ext = Math.max(0, Math.round(H - PR.y - PR.h) - 12)
      const boxLeft = PR.x + PR.w / 2 - br.width / 2
      const boxTop = H - 12 - (PR.h + ext)
      /* 口袋作画盒：条那么宽，从条沿往上够到口袋最高点（面板越高种子越大，不写死） */
      const room = psPouchRoom(PR.h)
      const pouchBox = { x: br.left, y: br.top - room, w: br.width, h: room }
      return {
        PW: PR.w,
        PH: PR.h,
        W: br.width,
        ext,
        pouchBox,
        m: {
          bl: br.left,
          bt: br.top,
          bw: br.width,
          bh: br.height,
          R,
          bx,
          PR,
          offPouch: { x: pouchBox.x, y: pouchBox.y },
          offDrop: { x: boxLeft, y: boxTop },
        },
      }
    },
    [playerBarRef],
  )
  /* 把一帧写到四个元素上：料（blob）、条边（svg）、面板、内容 */
  /** @param {HTMLElement} el @param {ReturnType<typeof psGeom>} s */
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
    const inner = /** @type {HTMLElement | null} */ (el.querySelector('.ps-inner'))
    if (inner) {
      inner.style.opacity = s.on ? '0' : String(s.contentOp)
      inner.style.transform = `translate(${s.dx.toFixed(2)}px, ${s.dy.toFixed(2)}px) scale(${s.ss.toFixed(4)})`
      /*
       * 两条模糊叠加：s.blur 对应「形状尚未稳定」（缩小时按比例模糊，避免小样露出细节），
       * s.contentBlur 对应「内容过渡」（旧内容先模糊、形状到位后再清晰）。
       * 合并成一个 filter 字符串一次写入，分两次赋值会互相覆盖。
       */
      const fb = (s.blur || 0) + (s.contentBlur || 0)
      inner.style.filter = fb > 0.05 ? `blur(${fb.toFixed(2)}px)` : ''
    }
  }
  /* 只吃 ref 与常量，引用恒定：这样依赖它的 effect 不会每次渲染重跑（重跑＝动画重播） */
  /** @type {(el: HTMLElement, dir: number, done?: () => void) => void} */
  const psRun = useCallback((el, dir, done) => {
    const g = psGeoRef.current
    cancelAnimationFrame(psRafRef.current)
    const morph = g.m
    if (!morph) {
      done?.()
      return
    }
    /* 用户要求减少动态效果时不播形变：退化成 1ms 的一帧到位 */
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    const dur = reduce
      ? 1
      : (dir > 0 ? PS_DUR.in : PS_DUR.out) * 1000 * (import.meta.env.DEV ? window.__psSlow || 1 : 1)
    if (import.meta.env.DEV) {
      window.__psDur = dur
      window.__psT0 = performance.now()
    }
    const t0 = performance.now()
    /*
     * 起始那一帧同步写上去：盒子刚撑成 920 宽、面板那一刻还是整块不透明的大板，要等到下一次 rAF 才藏起来。窗口被遮挡时 rAF 会被节流到几帧每秒，中间那段
     * 就会在那几帧里露一个大板 —— 所以第 0 帧不等 rAF。
     */
    psApply(el, psGeom(dir > 0 ? 0 : 1, morph))
    /** @param {number} now */
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur)
      const t = dir > 0 ? p : 1 - p // 退场 = 同一条 t 倒放
      psApply(el, psGeom(t, morph))
      if (p < 1) psRafRef.current = requestAnimationFrame(tick)
      else done?.()
    }
    psRafRef.current = requestAnimationFrame(tick)
  }, [])
  /*
   * 播放设置弹层不直接 setShowPlayerSettings(false)：先把形状倒放完（PS_DUR.out）
   * 再真正卸载。所有关闭入口（遮罩 / × / Esc / 打开别的弹层）都走这一个函数。定义在 psRun 之后：依赖数组在创建那一刻就要读到 psRun（放在前面会撞上 TDZ）。
   */
  const closePlayerSettings = useCallback(() => {
    if (psClosingRef.current) return
    const el = psPopRef.current
    if (!el) {
      setShowPlayerSettings(false)
      return
    }
    psClosingRef.current = true
    cancelAnimationFrame(psRafRef.current)
    /*
     * 入场还没跑完就关（此刻盒子还撑着 920 宽、贴底 12）—— 先把盒子还原再量，否则量到的是那块大板，倒放会从一块 920×436 的玻璃板开始。keepSide：保留入场的测量值，退场的 psBoxOn
     * 就不必再强制量一次（见 psBoxOff 注释）。
     */
    if (psSideRef.current) psBoxOff(el, true)
    el.style.pointerEvents = 'none' // 倒放期间不收鼠标
    /* 退场前重量一次（面板高度可能随字号变过），把盒子重新撑开再倒放 */
    psGeoRef.current = psMeasure(el)
    if (!psGeoRef.current.m) {
      psClosingRef.current = false
      setShowPlayerSettings(false)
      if (psPendingOpenRef.current) {
        psPendingOpenRef.current = false
        requestAnimationFrame(() => setShowPlayerSettings(true))
      }
      return
    }
    psBoxOn(el)
    const g = psGeoRef.current
    if (g.m) psApply(el, psGeom(1, g.m))
    psRun(el, -1, () => {
      psClosingRef.current = false
      /*
       * 卸载前先把面板判成不可见：最后一帧 t=0 虽然已经裁成一条 6px 的小片，但从这一帧到 React 真正把它摘掉之间还有一个提交周期。把 visibility
       * 关掉，中间态无论被绘制几次都不会出现"面板又完整地闪一下"。
       */
      el.style.visibility = 'hidden'
      psFinish() // 只收口袋与条上的 class，不还原面板样式
      setShowPlayerSettings(false)
      if (psPendingOpenRef.current) {
        psPendingOpenRef.current = false
        // 等 React 提交卸载后再开，否则同一轮 setState(false)->true 会被合并成不卸载。
        requestAnimationFrame(() => setShowPlayerSettings(true))
      }
    })
  }, [psRun, psBoxOn, psMeasure, psBoxOff])
  useLayoutEffect(() => {
    if (!showPlayerSettings) return
    const el = psPopRef.current
    if (!el) return
    psGeoRef.current = psMeasure(el)
    if (!psGeoRef.current.m) return undefined
    if (import.meta.env.DEV) {
      window.__psGeo = psGeoRef.current
      window.__psG = psGeom
    }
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
      // 取帧钩子：__psStop 停掉 rAF，__psPaint(t) 把某一刻的形状直接钉上去
      installPsDevHooks({
        stop: () => {
          cancelAnimationFrame(psRafRef.current)
          return 'stopped'
        },
        /** @param {number} t */
        paint: (t) => {
          const g = psGeoRef.current
          if (!g.m) return 'no-geo'
          psBoxOn(el) // 钉帧时盒子必须是撑开的状态
          const s = psGeom(t, g.m)
          psApply(el, s)
          return JSON.stringify({
            t,
            ss: +s.ss.toFixed(3),
            dy: +s.dy.toFixed(1),
            dx: +s.dx.toFixed(1),
            on: s.on,
            fill: +s.sheetFill.toFixed(2),
            line: +s.lineOp.toFixed(2),
            sh: +s.shOp.toFixed(2),
          })
        },
      })
    }
    return () => {
      cancelAnimationFrame(psRafRef.current)
      // 卸载/重开时摘掉临时形变 class，避免播放条永久带 .ps-morphing。
      if (psBarRef.current) psBarRef.current.classList.remove('ps-morphing')
      // 卸载时连测量 ref 一起清掉，下次打开重新按当前字号/窗口量，不复用旧几何。
      psBarRef.current = null
      psPadRef.current = 0
      psSideRef.current = null
      psClosingRef.current = false
      if (import.meta.env.DEV) {
        delete window.__psStop
        delete window.__psPaint
        delete window.__psDur
        delete window.__psT0
        delete window.__psGeo
        delete window.__psG
      }
    }
  }, [showPlayerSettings, psRun, psBoxOn, psMeasure, psBoxOff])

  return {
    showPlayerSettings,
    setShowPlayerSettings,
    openPlayerSettings,
    closePlayerSettings,
    psBtnRef,
    psPopRef,
    psBlobRef,
    psBlobBodyRef,
    psRimRef,
    psRimBaseRef,
    psDropRef,
  }
}
