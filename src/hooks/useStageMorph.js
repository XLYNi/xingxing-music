import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import useModalFocus from './useModalFocus.js'
import { STAGE } from '../ui/stageConstants.js'
import { shapeFrame } from '../ui/stageShape.js'
import { applyStageFrame, STAGE_DUR } from '../ui/liquidStage.js'
import { installStageDevHooks, pinnedStageTime } from '../ui/stageDevHooks.js'
import { setChromeGlassSuspended } from '../ui/glassSurfaces.js'

/*
 * 「正在播放」全屏浮层的几何、转场与关闭手势。
 * 浮层从播放条左端圆头鼓出，收回时同一套帧函数倒放。
 * 这里只负责形状；页面内容由 App 通过 renderStage 注入。
 */
/**
 * @typedef {{
 *   view: string,
 *   setView: import('react').Dispatch<import('react').SetStateAction<string>>,
 * }} StageMorphArgs
 */
/** @param {StageMorphArgs} args */
export default function useStageMorph({ view, setView }) {
  const stageOriginRef = useRef(
    /** @type {(import('react').CSSProperties & Record<string, string>) | null} */ (null),
  )
  const playerBarRef = useRef(/** @type {HTMLElement | null} */ (null))
  const stageGeoRef = useRef(
    /** @type {{ bl: number, bt: number, bw: number, bh: number, R: number, iw: number, ih: number, coverCx?: number } | null} */ (
      null
    ),
  )
  const sheetRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const blobWrapRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const blobRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const rimRef = useRef(/** @type {SVGPathElement | null} */ (null))
  const sRimRef = useRef(/** @type {SVGPathElement | null} */ (null))
  const archRimRef = useRef(/** @type {SVGPathElement | null} */ (null))
  const shSheetRef = useRef(/** @type {SVGPathElement | null} */ (null))
  const [stageClosing, setStageClosing] = useState(false)
  const closeStageRef = useRef(() => {})

  const closeStage = useCallback(() => {
    if (view !== 'stage' || stageClosing) return
    setStageClosing(true)
  }, [view, stageClosing])

  useEffect(() => {
    closeStageRef.current = closeStage
  }, [closeStage])

  /* 全屏播放页也是 modal（role="dialog" aria-modal），Tab 必须在页内循环，否则一按 Tab 焦点就跑到被盖住的库页上。退场期间放开，避免焦点被钉在正在消失的元素里。 */
  useModalFocus(view === 'stage' && !stageClosing, sheetRef)

  /*
   * 舞台铺满时下层功能层一律停掉折射滤镜（见 glassSurfaces 的 chromeSuspended）。必须等退场动画结束、view 真正离开 stage 后才恢复，否则收起过程中侧栏会突然
   * 重新挂上玻璃，露出 0.82s 的材质跳变。
   */
  useEffect(() => {
    setChromeGlassSuspended(view === 'stage')
    return () => setChromeGlassSuspended(false)
  }, [view])

  // 退场动画放完再卸载；动画被系统关掉时也不至于卡住
  useEffect(() => {
    if (!stageClosing) return
    // 慢放调试（--stage-morph-out）时也跟着等，别把动画截断
    const slow = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--stage-morph-out'))
    const wait = Number.isFinite(slow) && slow > 0 ? slow * 1000 + 80 : STAGE_DUR.out * 1000 + 80
    const t = setTimeout(() => {
      setView('browse')
      setStageClosing(false)
    }, wait)
    return () => clearTimeout(t)
  }, [stageClosing, setView])

  // 锚点取播放条左端圆头的圆心：它的上弧是这条胶囊唯一的“角”，液体从这里被拉出去、抽细、拽断，断下来那块就是浮层的等比缩小版。
  const toggleStage = () => {
    if (view === 'stage') {
      closeStage()
      return
    }
    const bar = playerBarRef.current
    const br = bar ? bar.getBoundingClientRect() : null
    const cover = bar ? bar.querySelector('.bar-cover-btn') : null
    const cr = cover ? cover.getBoundingClientRect() : null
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
      iw: window.innerWidth,
      ih: window.innerHeight,
      coverCx: cr ? cr.left + cr.width / 2 : br ? br.left + 40 : window.innerWidth / 2,
    }
    setStageClosing(false)
    setView('stage')
  }

  // 逐帧算轮廓：条的一整圈边、鼓包那块料、水珠的裁切共用同一份几何，所以“鼓起来”的是条自己的边，而不是贴上去的另一个形状。
  // 退场不另写关键帧——同一函数把 t 从 1 跑到 0，就是逐帧倒放。
  useLayoutEffect(() => {
    if (view !== 'stage') return
    const sheet = sheetRef.current
    const geo = stageGeoRef.current
    if (!sheet || !geo) return
    const root = getComputedStyle(document.documentElement)
    const cssDur = parseFloat(root.getPropertyValue(stageClosing ? '--stage-morph-out' : '--stage-morph'))
    const dur = Math.round(
      (Number.isFinite(cssDur) && cssDur > 0 ? cssDur : stageClosing ? STAGE_DUR.out : STAGE_DUR.in) * 1000,
    )
    const from = stageClosing ? 1 : 0
    const to = stageClosing ? 0 : 1
    const els = {
      sheet,
      blobWrap: blobWrapRef.current,
      blob: blobRef.current,
      rim: rimRef.current,
      sRim: sRimRef.current,
      archRim: archRimRef.current,
      shSheet: shSheetRef.current,
      content: /** @type {HTMLElement | null} */ (sheet.querySelector('.stage')),
      // 鼓包那块料要跟着主题走：和浮层同一个 --surface
      tone: root.getPropertyValue('--surface').trim() || '255, 255, 255',
    }
    // 生产版本只走 DOM 材质。清掉历史 A/B 叠加可能残留在 sheet 上的透明度/可见性，避免上次关闭动画把面板留在半透明状态。
    sheet.style.opacity = '1'
    sheet.style.visibility = ''
    applyStageFrame(els, from, geo) // paint 之前先把首帧写进去，避免闪一下整屏
    // 面板本身是全屏固定尺寸，动画期间不会变；每帧 getBoundingClientRect 会在
    // applyStageFrame 写样式后强制布局，导致整个转场 layout thrash。这里只量一次。
    let sheetRect = sheet.getBoundingClientRect()

    /** @param {number} tv */
    const frameOf = (tv) =>
      shapeFrame({
        t: tv,
        geo,
        sheetRect: tv >= STAGE.PANEL_FROM_SHEET ? sheetRect : null,
        W: window.innerWidth,
        H: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
      })

    /** @param {number} tv */
    const paint = (tv) => {
      applyStageFrame(els, tv, geo)
    }
    // 播放页打开期间窗口尺寸可能变化（最大化/还原/拖边）；几何只在 toggleStage 时量过一次，不重算的话整屏轮廓仍是旧视口大小。防抖后只重算 iw/ih，并把当前稳定帧重画一次。
    let resizeTimer = 0
    const onStageResize = () => {
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        // 只改 iw/ih 会让胶囊锚点、条宽高、圆角仍是旧视口几何，最大化/还原后整屏轮廓会错位；这里和 toggleStage 一样重新量一遍。
        const bar = playerBarRef.current
        const br = bar ? bar.getBoundingClientRect() : null
        const cover = bar ? bar.querySelector('.bar-cover-btn') : null
        const cr = cover ? cover.getBoundingClientRect() : null
        const R = (bar && parseFloat(getComputedStyle(bar).borderTopLeftRadius)) || 38
        const bt = br ? br.top : window.innerHeight - 92
        const cx = br ? br.left + R : window.innerWidth / 2
        Object.assign(geo, {
          bl: br ? br.left : 0,
          bt,
          bw: br ? br.width : window.innerWidth,
          bh: br ? br.height : 76,
          R,
          cx,
          iw: window.innerWidth,
          ih: window.innerHeight,
          coverCx: cr ? cr.left + cr.width / 2 : br ? br.left + 40 : window.innerWidth / 2,
        })
        sheetRect = sheet.getBoundingClientRect()
        // 视口变化期间若还在转场，rAF 会继续用新 geo；这里只补画稳定帧。
        paint(stageClosing ? 0 : 1)
      }, 120)
    }
    window.addEventListener('resize', onStageResize)
    // 形状探针（仅 dev）整体收在 ui/stageDevHooks.js，生产构建里是空清理。
    const teardown = installStageDevHooks({ frameOf, paint })
    // 系统开启“减少动效”时不跑 rAF，直接落到终帧（此前只有 CSS 媒体查询，JS 驱动这条漏了）
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      paint(to)
      return () => {
        clearTimeout(resizeTimer)
        window.removeEventListener('resize', onStageResize)
        teardown()
      }
    }
    let raf = 0
    let start = 0
    /** @param {number} now */
    const step = (now) => {
      if (!start) start = now
      const k = Math.min(1, (now - start) / dur)
      paint(pinnedStageTime(from + (to - from) * k))
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(resizeTimer)
      window.removeEventListener('resize', onStageResize)
      teardown()
    }
    // 只随打开/关闭重启转场：theme/wall 变化（设置弹层、换壁纸）不应重播 0.82s 的形态动画。
    // 转场中读取的 --surface 只是当下的料色，重新开播放页时会重新取。
  }, [view, stageClosing])

  const stageOriginStyle = view === 'stage' ? stageOriginRef.current || undefined : undefined
  // 下划收起：滚轮累计 + 触摸下滑。歌词区自己滚，不参与收起
  const swipeY = useRef(/** @type {number | null} */ (null))
  /* 滚轮下拉关闭：触控板一次轻扫会产生几十个 deltaY 仅 2~6 的小事件。
     若单帧 deltaY > 28 就关闭，轻微一蹭也会误触；改为 600ms 内累计 110 才关闭。 */
  const wheelAccRef = useRef(/** @type {{ d: number, t: number }} */ ({ d: 0, t: 0 }))
  /** @param {import('react').WheelEvent<HTMLElement>} e */
  const onStageWheel = (e) => {
    if (e.target instanceof Element && e.target.closest('.stage-lyrics')) return
    if (stageClosing) return
    const now = performance.now()
    const acc = wheelAccRef.current
    if (now - acc.t > 600) acc.d = 0
    acc.t = now
    acc.d += e.deltaY
    if (acc.d > 110) {
      acc.d = 0
      closeStage()
    }
  }
  /** @param {import('react').TouchEvent<HTMLElement>} e */
  const onStageTouchStart = (e) => {
    swipeY.current = e.touches[0]?.clientY ?? null
  }
  /** @param {import('react').TouchEvent<HTMLElement>} e */
  const onStageTouchEnd = (e) => {
    const start = swipeY.current
    swipeY.current = null
    if (start == null) return
    const end = e.changedTouches?.length ? (e.changedTouches[0]?.clientY ?? start) : start
    if (end - start > 60) closeStage()
  }

  return {
    stageClosing,
    closeStage,
    closeStageRef,
    toggleStage,
    stageOriginStyle,
    playerBarRef,
    sheetRef,
    blobWrapRef,
    blobRef,
    rimRef,
    sRimRef,
    archRimRef,
    shSheetRef,
    onStageWheel,
    onStageTouchStart,
    onStageTouchEnd,
  }
}
