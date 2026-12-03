/*
 * 播放条封面根的几何：喉头（headAt）与封面鼓包（coverLiftGeom）
 *
 * 时间表 T 与封面单层料形状参数 COVER 放在这里，是因为这两段几何是唯一消费方；
 * 主文件只消费「时间 → 形状」的结果。函数本身无 DOM、无状态，保持纯计算。
 */
import { seg, lerp, easeIn, easeOut, easeInOut, r2 } from './liquidMath.js'
import { K, capsuleD } from './liquidPath.js'

/** @typedef {{ bl: number, bt: number, bw: number, bh: number, R: number, iw: number, ih: number, coverCx?: number }} StageGeom */
/** @typedef {(x: number, y: number) => string} PathFn */
/* 时间表按基准动效节奏折算：起鼓缓入、中段抽口袋、末段断颈，整体约 .82s。 */
export const T = { hump: 0.2, pull: 0.38, stretch: 0.44, snap: 0.5, settle: 0.522 }

/* 封面根单层料的形状参数；时间表仍共用 T。 */
export const COVER = {
  humpW: 56,
  humpH: 34,
  pullW: 64,
  pullH: 58,
  pullRoot: 42,
  stretchW: 84,
  stretchH: 80,
  stretchRoot: 22,
}
/* 坐标格式化：off 是给 blob 用的局部原点（它的 clip 坐标以自身盒子为原点） */
/** @param {{ x: number, y: number }} off @returns {PathFn} */
export const fmt = (off) => (x, y) => `${r2(x - off.x)} ${r2(y - off.y)}`
/** @type {{ x: number, y: number }} */
export const ZERO = { x: 0, y: 0 }
/*
 * ------------------------------------------------- 喉头：一块"整窗等比缩小"的面板
 * 注意"头"不是一开始就等比缩放 —— 基准动效里它先是**一个扁圆的口袋**（宽而浅），被丝抽着长高、最后才变成面板那个比例。所以 w/h 分开给：.12 44×14（浅口袋）/ .25
 * 54×22（收口成袋）/ .35 113×76（= 面板的等比缩小版）。左缘一路压在条左壁 x=bl 上 —— 口袋的"外侧"就是条侧壁的**直线延续**，0 时刻它才收回到圆头顶点，于是 t→0
 * 正好退化成标准胶囊。
 */
/** @param {number} t @param {StageGeom} g */
export function headAt(t, g) {
  const capx = g.bl + g.R
  const seedS = g.bh / g.ih
  const seedW = seedS * g.iw
  const seedH = seedS * g.ih
  /* 断颈那一帧，水珠离条沿 22px —— 那就是"丝"被抽断的位置。种子盒子和口袋最后一下**严格重合**，所以两头必须用同一个值，否则断颈跳。 */
  const seedRoom = 30
  /* 说明：建成形状时头的左壁是钉在 x = bl（条的最左切线）上的，所以 cx 在这里只影响"脖子的位置"，不影响左壁 —— 别再拿它当左缘用了 */
  const cxPeak = capx + 34
  if (t >= T.snap) {
    // 断开之后头立刻缩回圆头里（一个渲染帧的量，条当帧复原）
    const k = seg(t, T.snap, T.settle)
    return {
      w: lerp(seedW, 0, k),
      h: lerp(seedH, 0, k),
      room: lerp(seedRoom, 0, k),
      cx: lerp(cxPeak, capx, k),
      seedS,
      seedW,
      seedH,
      seedRoom,
    }
  }
  const cx = lerp(capx, cxPeak, easeOut(seg(t, 0, T.pull)))
  let w, h, room
  if (t >= T.pull) {
    /*
     * 抽丝期分两段，是基准动效里最关键的一拍：
     * - pull–stretch：袋子先收成窄团（52×62 → 58×68，比面板瘦），离沿 20px，
     *   这 20px 就是丝的高度；
     * - stretch–snap：丝把袋团抽成目标面板的宽高比（58×68 → 113×76），
     *   两三帧内完成，然后断开。
     * 若直接从宽扁状态抽到面板尺寸，袋子会一直像一块宽而扁的牌子。
     */
    const kBase = seg(t, T.pull, T.stretch)
    const kStr = easeIn(seg(t, T.stretch, T.snap))
    w = lerp(lerp(60, 64, kBase), seedW, kStr)
    h = lerp(lerp(70, 74, kBase), seedH, kStr)
    room = seedRoom
  } else if (t >= T.hump) {
    const k2 = seg(t, T.hump, T.pull)
    // 口袋 → 液滴：一边离沿（0→30）、一边收窄长高（96×34 → 60×70）
    w = lerp(96, 60, k2)
    h = lerp(34, 70, k2)
    room = lerp(0, seedRoom, easeOut(k2))
  } else {
    const e = easeInOut(seg(t, 0, T.hump))
    w = 96 * e
    h = 34 * e
    room = 0
  }
  // 头心从圆头圆心往右飘 34px；t→0 时头塌成圆心一个点，整圈轮廓正好退化成标准胶囊
  return { w, h, room, cx, seedS, seedW, seedH, seedRoom }
}

/* 封面根：鼓包中轴对准封面中心，左侧根落在封面左上角附近的圆头弧上。
   0.20–0.38 收腰，0.38–0.50 把脖子抽细成丝；0.50 之后仍走原来的种子/面板。 */
/** @param {number} t @param {StageGeom} g */
export function coverLiftGeom(t, g) {
  const head = headAt(t, g)
  const seedCx = g.bl + head.seedW / 2
  const coverCx = typeof g.coverCx === 'number' && Number.isFinite(g.coverCx) ? g.coverCx : g.bl + g.R
  /* 断丝前把中轴从封面中心慢慢挪到种子中心，避免 0.5 瞬间横跳。 */
  const cx = lerp(coverCx, seedCx, easeInOut(seg(t, T.stretch, T.snap) ?? 0))

  let w = head.w
  let h = head.h
  if (t < T.hump) {
    const e = easeInOut(seg(t, 0, T.hump))
    w = COVER.humpW * e
    h = COVER.humpH * e
  } else if (t < T.pull) {
    const k = seg(t, T.hump, T.pull)
    w = lerp(COVER.humpW, COVER.pullW, k)
    h = lerp(COVER.humpH, COVER.pullH, k)
  } else {
    const kBase = seg(t, T.pull, T.stretch)
    const kStr = easeIn(seg(t, T.stretch, T.snap))
    w = lerp(lerp(COVER.pullW, COVER.stretchW, kBase), head.seedW, kStr)
    h = lerp(lerp(COVER.pullH, COVER.stretchH, kBase), head.seedH, kStr)
  }
  const room = head.room

  /* 根部宽度：起鼓时等于头宽（整段顶面一起抬），之后收成脖子。 */
  let root =
    t < T.hump
      ? w
      : t < T.pull
        ? lerp(COVER.humpW, COVER.pullRoot, easeInOut(seg(t, T.hump, T.pull)))
        : t < T.stretch
          ? lerp(COVER.pullRoot, COVER.stretchRoot, easeInOut(seg(t, T.pull, T.stretch)))
          : COVER.stretchRoot
  root = Math.min(root, w * 1.2)
  const maxRoot = Math.min(2 * (cx - (g.bl + 1)), 2 * (g.bl + g.bw - 1 - cx))
  root = Math.max(0, Math.min(root, maxRoot))

  const rootL = cx - root / 2
  const rootR = cx + root / 2
  const capCx = g.bl + g.R
  /** @param {number} x */
  const capY = (x) => {
    const u = Math.max(-g.R, Math.min(0, x - capCx))
    return g.bt + g.R - Math.sqrt(Math.max(0, g.R * g.R - u * u))
  }
  const rootLy = rootL < capCx ? capY(rootL) : g.bt
  const rootRy = rootR < capCx ? capY(rootR) : g.bt

  const yb = g.bt - room
  const top = yb - h
  const hl = cx - w / 2
  const hrr = cx + w / 2
  const bShape = seg(t, T.hump, T.snap)
  const hr = Math.max(1, Math.min(w, h) * lerp(0.5, 0.34, bShape))
  const hrx = lerp(w / 2, hr, bShape)
  const hry = lerp(h, hr, bShape)
  /* 抽丝段把袋底两角也收圆：底边只剩脖子宽度，读成液滴而不是方牌。 */
  const hrB = room > 0.5 ? Math.min(Math.min(w, h) * 0.42, Math.max(0, (w - root) / 2 - 2)) : 0
  /* 颈肩凹口加深；6px 的硬上限会让脖子和袋底折成直角，像棒棒糖。 */
  const fr = Math.min(16, root * 0.6, Math.max(0, (w - root) / 2 - 2))
  const nxL = cx - root / 2
  const nxR = cx + root / 2

  const on = w > 0.05 && h > 0.05 && t < T.snap

  /** @param {PathFn} p */
  function lobeBody(p) {
    let d = ''
    /* 左颈：从封面左上角的根部，升到袋底左缘；再做一个向内的凹圆角。 */
    const leftRise = rootLy - (yb + fr)
    d += `C${p(nxL, rootLy - leftRise * 0.55)} ${p(nxL, yb + fr + leftRise * 0.55)} ${p(nxL, yb + fr)}`
    if (fr > 0.4) {
      d += `C${p(nxL, yb + fr - K * fr)} ${p(nxL + fr - K * fr, yb)} ${p(nxL + fr, yb)}`
    } else {
      d += `L${p(nxL, yb)}`
    }
    /* 袋底左半边 → 头左下角 */
    d += `L${p(hl + hrB, yb)}`
    if (hrB > 0.4) {
      d += `C${p(hl + hrB - K * hrB, yb)} ${p(hl, yb - hrB + K * hrB)} ${p(hl, yb - hrB)}`
    }
    /* 头左壁 → 顶拱 → 头右壁 */
    d += `L${p(hl, top + hry)}`
    d += `C${p(hl, top + hry - K * hry)} ${p(hl + hrx - K * hrx, top)} ${p(hl + hrx, top)}`
    if (hrr - hrx - (hl + hrx) > 0.4) d += `L${p(hrr - hrx, top)}`
    d += `C${p(hrr - hrx + K * hrx, top)} ${p(hrr, top + hry - K * hry)} ${p(hrr, top + hry)}`
    d += `L${p(hrr, yb - hrB)}`
    if (hrB > 0.4) {
      d += `C${p(hrr, yb - hrB + K * hrB)} ${p(hrr - hrB + K * hrB, yb)} ${p(hrr - hrB, yb)}`
    }
    /* 袋底右半边 → 右颈凹圆角 → 根部 */
    d += `L${p(nxR - fr, yb)}`
    if (fr > 0.4) {
      d += `C${p(nxR - fr + K * fr, yb)} ${p(nxR, yb + fr - K * fr)} ${p(nxR, yb + fr)}`
    }
    const rightFall = rootRy - (yb + fr)
    d += `C${p(nxR, yb + fr + rightFall * 0.55)} ${p(rootR, rootRy - rightFall * 0.55)} ${p(rootR, rootRy)}`
    return d
  }

  const pAbs = fmt(ZERO)
  let rim
  if (on) {
    const right = g.bl + g.bw
    const ybBar = g.bt + g.bh
    const k = K * g.R
    rim = `M${pAbs(rootR, rootRy)}`
    rim += `L${pAbs(right - g.R, g.bt)}`
    rim += `C${pAbs(right - g.R + k, g.bt)} ${pAbs(right, g.bt + g.R - k)} ${pAbs(right, g.bt + g.R)}`
    rim += `L${pAbs(right, ybBar - g.R)}`
    rim += `C${pAbs(right, ybBar - g.R + k)} ${pAbs(right - g.R + k, ybBar)} ${pAbs(right - g.R, ybBar)}`
    rim += `L${pAbs(g.bl + g.R, ybBar)}`
    rim += `C${pAbs(g.bl + g.R - k, ybBar)} ${pAbs(g.bl, ybBar - g.R + k)} ${pAbs(g.bl, ybBar - g.R)}`
    rim += `L${pAbs(g.bl, g.bt + g.R)}`
    /* 左端圆头的上弧只画到根；根以上交给鼓包，根以下仍是原来的圆头。 */
    if (rootL <= capCx + 0.01) {
      rim += `A${g.R} ${g.R} 0 0 1 ${pAbs(rootL, rootLy)}`
    } else {
      rim += `A${g.R} ${g.R} 0 0 1 ${pAbs(capCx, g.bt)}`
      rim += `L${pAbs(rootL, rootLy)}`
    }
    rim += lobeBody(pAbs)
    rim += 'Z'
  } else {
    rim = capsuleD(g, pAbs)
  }

  return {
    on,
    rim,
    /* 单层料自己就是整条 + 鼓包；blob 字段保留给旧调用点，视觉上不再使用 */
    top,
    bottom: g.bt + g.bh,
    blob: 'M0 0 L0 0 Z',
    sheet: 'M0 0 L0 0 Z',
    sheetOpacity: 0,
    sheetFill: 0,
    dropRim: 0,
    contentOpacity: 0,
    contentT: null,
    contentBlur: 0,
    shadowSheet: null,
  }
}
