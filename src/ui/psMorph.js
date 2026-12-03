/*
 * ---------------------------------------------------- 播放设置弹层的"生出来"
 * 跟封面页那个浮层（ui/liquidStage.js）同一套做法，不是另画一个形状：- **边**：播放条那一整圈轮廓改用 SVG 一条路径描边（`capsuleOutline`，与封面页那边
 * 的 `capsuleD` 同一套圆角画法）。口袋自己那圈也是描边路径，但**底边不画**；同时
 * 用 stroke-dasharray 把条沿在两只袋脚之间那段挖掉 —— 于是整条边在袋脚处断开、
 * 口袋的线接上去，读起来是"条沿被顶出去"，而不是"一条白包贴在条上"。- **料**：口袋里那块料是条自己的透光梯度（上亮下沉的一层薄膜），不是面板那层
 * 0.62 的白 —— 那层白一上去，口袋立刻比条白一个档，就成了一块独立的白胶囊。- **面板**：断丝那一帧，形状直接换成面板的等比小样（同一位置同一尺寸），之后
 * 原地长大；它自己的边（`.ps-drop-rim`）跟着长大淡掉，最后交回 CSS 的边框。出口钉在「播放设置」那颗钮正上方的条沿上（`m.bx`），而面板最终停在整页正中 ——
 * 横移只发生在丝最细的那几十毫秒里，袋子和丝整段都还在按钮上方。坐标：除面板自己的 clip（局部于面板盒子）以外，全部用**窗口绝对像素** ——
 * SVG 就画在窗口坐标系里，口袋路径也由同一个函数给出，两边不会错位。
 */

import { K, roundRectD } from './liquidPath.js'
import { lerp, seg, smooth, easeIn, r2 } from './liquidMath.js'
import { neckLimit } from './fieldBridge.js'

export const PS_T = { hump: 0.16, lift: 0.36, stretch: 0.46, snap: 0.5 }
export const PS_DUR = { in: 0.6, out: 0.44 }
const PS_SEED = 0.3 // 断丝那一帧的水珠 = 面板的 30% 等比小样
const PS_LIFT = 34 // 抬离段袋子底离开条沿的高度（丝刚成形时的长度）
const PS_ROOM_BASE = 42 // 抽丝段结束时的丝长
const PS_ROOM_PAD = 22 // 口袋作画盒在最高点之上留的余量
const PS_FILL_MIN = 0.05 // 口袋的料：一层薄膜（条的实测密度就是这么薄）

/** @typedef {{ x: number, y: number }} Pt */
/** @typedef {{ x: number, y: number, w: number, h: number, r: number }} Rect */
/** @typedef {{ nw: number, footY: number }} Strand */
/** @typedef {{ bl: number, bt: number, bw: number, bh: number, R: number }} Capsule */
/** @typedef {Capsule & { bx: number, PR: Rect, offPouch: Pt, offDrop: Pt }} Morph */

/*
 * 口袋作画盒（blob）要从条沿往上够多高：面板越大，种子越大 —— 写死 200 的话
 * 字号调大一档种子就会顶出盒子被裁掉。
 */
/** @param {number} panelH */
export const psPouchRoom = (panelH) => Math.ceil(PS_ROOM_BASE + panelH * PS_SEED + PS_ROOM_PAD)

/** @param {number} x @param {number} y @param {Pt} off */
const p2 = (x, y, off) => `${r2(x - off.x)} ${r2(y - off.y)}`

/*
 * 口袋那圈轮廓：底边不画（open），另给一条把底边连上的闭合版（closed，只用来当
 * 料的 clip）。两条都用同一组脚点，这样"条的边从哪里断开"和"口袋从哪里长出来"
 * 永远对得上。rect 是口袋本体；strand 给出丝宽和它落脚的 y（条上沿）。
 */
/** @param {Rect} rect @param {Strand | null} strand @param {Pt} off */
function pouchPaths(rect, strand, off) {
  /** @param {number} x @param {number} y */
  const p = (x, y) => p2(x, y, off)
  const { x, y, w, h, r } = rect
  const x2 = x + w
  const y2 = y + h
  const cx = x + w / 2
  const gap = strand ? strand.footY - y2 : 0
  /* 袋底一离开沿就得有丝：这里只留"丝宽已经细到看不见"才退化成光袋子。门槛不设成 0.8 那种像素宽度 —— 断丝前那几毫秒 nw 已经掉到 0.5 以下，用像素门槛会让袋底悬空、缝里什么都没有。 */
  const neck = !!strand && strand.nw > 0.02 && gap > 0.25 && strand.nw < w / 2 - 2
  const rr0 = Math.max(0.5, Math.min(r, w / 2, h / 2))
  let d
  let xl, xr
  if (neck) {
    const nw = strand.nw
    const footY = strand.footY
    /* 凹角半径：既不能超过丝露出来的高度（超了就翻到沿下面去），也不能超过丝的半宽 */
    const cr = Math.max(0.5, Math.min(12, gap * 0.55, nw * 0.9))
    xl = cx - nw
    xr = cx + nw
    const rr = Math.max(0.5, Math.min(r, w / 2 - nw - 3, h / 2))
    d = `M${p(xl, footY)}`
    d += `L${p(xl, y2 + cr)}`
    d += `Q${p(xl, y2)} ${p(xl - cr, y2)}` // 左凹角：丝的竖壁拗向袋底
    d += `L${p(x + rr, y2)}` // 袋底左段
    d += `C${p(x + rr - K * rr, y2)} ${p(x, y2 - rr + K * rr)} ${p(x, y2 - rr)}`
    d += `L${p(x, y + rr)}`
    d += `C${p(x, y + rr - K * rr)} ${p(x + rr - K * rr, y)} ${p(x + rr, y)}`
    d += `L${p(x2 - rr, y)}`
    d += `C${p(x2 - rr + K * rr, y)} ${p(x2, y + rr - K * rr)} ${p(x2, y + rr)}`
    d += `L${p(x2, y2 - rr)}`
    d += `C${p(x2, y2 - rr + K * rr)} ${p(x2 - rr + K * rr, y2)} ${p(x2 - rr, y2)}`
    d += `L${p(xr + cr, y2)}`
    d += `Q${p(xr, y2)} ${p(xr, y2 + cr)}` // 右凹角
    d += `L${p(xr, footY)}`
  } else {
    /*
     * 还只是个扁拱：底边左右两个圆角之间的那段平底就是"条的沿"，所以开口落在
     * 两个圆角的端点上。
     */
    const rr = rr0
    xl = x + rr
    xr = x2 - rr
    d = `M${p(xl, y2)}`
    d += `C${p(xl - K * rr, y2)} ${p(x, y2 - rr + K * rr)} ${p(x, y2 - rr)}`
    d += `L${p(x, y + rr)}`
    d += `C${p(x, y + rr - K * rr)} ${p(x + rr - K * rr, y)} ${p(x + rr, y)}`
    d += `L${p(x2 - rr, y)}`
    d += `C${p(x2 - rr + K * rr, y)} ${p(x2, y + rr - K * rr)} ${p(x2, y + rr)}`
    d += `L${p(x2, y2 - rr)}`
    d += `C${p(x2, y2 - rr + K * rr)} ${p(x2 - rr + K * rr, y2)} ${p(xr, y2)}`
  }
  return { open: d, closed: `${d}L${p(xl, y2)}Z`, xl, xr }
}

/*
 * 条的外轮廓：从左上圆角之后起步、沿上沿向右绕一整圈。起点固定 + 各段弧长已知，才能用 stroke-dasharray 把两只脚之间那段"挖掉" ——
 * 挖掉之后条沿在袋脚处是断开的，口袋那圈线接上去就是**同一根线**，读起来是"条的边被顶出去"，而不是"一只白包压在条上"。
 */
/** @param {Capsule} g @param {Pt} off */
function capsuleOutline(g, off) {
  const { bl: L, bt: T, bw, bh, R } = g
  const Rt = L + bw
  const B = T + bh
  /** @param {number} x @param {number} y */
  const p = (x, y) => p2(x, y, off)
  const a1 = Math.max(1, Rt - R - (L + R))
  const s = Math.max(1, B - R - (T + R))
  const q = (Math.PI * R) / 2
  let d = `M${p(L + R, T)}L${p(Rt - R, T)}`
  d += `C${p(Rt - R + K * R, T)} ${p(Rt, T + R - K * R)} ${p(Rt, T + R)}`
  d += `L${p(Rt, B - R)}`
  d += `C${p(Rt, B - R + K * R)} ${p(Rt - R + K * R, B)} ${p(Rt - R, B)}`
  d += `L${p(L + R, B)}`
  d += `C${p(L + R - K * R, B)} ${p(L, B - R + K * R)} ${p(L, B - R)}`
  d += `L${p(L, T + R)}`
  d += `C${p(L, T + R - K * R)} ${p(L + R - K * R, T)} ${p(L + R, T)}`
  const P = 2 * a1 + 2 * s + 4 * q
  /*
   * 沿上某一点的弧长：落在上沿直线段上就是直线距离，落进右上圆角就换成圆心角 —
   * 口袋最窄的时候（6px）两只脚正好在圆角里，这一步不能省。
   */
  /** @param {number} x */
  const at = (x) => {
    if (x <= Rt - R) return Math.max(0, x - (L + R))
    return a1 + R * Math.asin(Math.max(-1, Math.min(1, (x - (Rt - R)) / R)))
  }
  return { d: `${d}Z`, P, at }
}

/*
 * t ∈ [0,1] → 这一帧的形状（口袋本体 + 是否还连着丝 + 是否已经断丝）。m = { bl, bt, bw, bh, R, bx, PR:{x,y,w,h}, offPouch:{x,y},
 * offDrop:{x,y} }
 * 全部是窗口绝对像素，除了两条 clip 用的 off（各自元素的盒子原点）。
 */
/** @param {number} t @param {Morph} m */
export function psShape(t, m) {
  const PR = m.PR
  const bt = m.bt
  const pcx = PR.x + PR.w / 2
  const seedW = PR.w * PS_SEED
  const seedH = PR.h * PS_SEED
  const rSeed = Math.min(seedW, seedH) * 0.42
  let w, h, botY, nw, r, ss

  if (t < PS_T.hump) {
    // 1) 贴条沿鼓出一只扁口袋（两只脚就踩在沿上）
    const e = smooth(seg(t, 0, PS_T.hump))
    w = lerp(6, 116, e)
    h = lerp(6, 30, e)
    botY = bt
    nw = w / 2
    r = h / 2
    ss = 0.07
  } else if (t < PS_T.lift) {
    // 2) 抬离 + 收腰
    const k = smooth(seg(t, PS_T.hump, PS_T.lift))
    const kn = smooth(seg(t, PS_T.hump + 0.02, PS_T.hump + 0.14))
    w = lerp(116, 122, k)
    h = lerp(30, 92, k)
    nw = lerp(58, 9, kn)
    r = Math.min(w, h) * lerp(0.5, 0.44, k)
    ss = lerp(0.07, 0.16, k)
    /* 腰还粗的时候袋底就还贴在沿上 —— 先鼓、再收腰、最后才抬离。顺序反了就会出现"袋底离沿两像素却没画出丝"的悬空缝。 */
    botY = bt - (nw <= w / 2 - 4 ? PS_LIFT * smooth(seg(t, 0.2, PS_T.lift)) : 0)
  } else if (t < PS_T.stretch) {
    // 3) 丝把口袋抽成面板的比例
    const k = smooth(seg(t, PS_T.lift, PS_T.stretch))
    w = lerp(122, seedW, k)
    h = lerp(92, seedH, k)
    botY = bt - lerp(PS_LIFT, PS_ROOM_BASE, k)
    nw = lerp(9, 5, k)
    r = lerp(Math.min(122, 92) * 0.44, rSeed, k)
    ss = lerp(0.16, PS_SEED, k)
  } else {
    // 4) 断丝 → 种子原地长大成面板（横心已经在面板正中，不再动）
    const kn = seg(t, PS_T.stretch, PS_T.snap)
    nw = lerp(5, 0, kn)
    const e = easeIn(seg(t, PS_T.snap, 1))
    w = lerp(seedW, PR.w, e)
    h = lerp(seedH, PR.h, e)
    botY = lerp(bt - PS_ROOM_BASE, PR.y + PR.h, e)
    r = lerp(rSeed, 16, e)
    ss = lerp(PS_SEED, 1, e)
  }

  /*
   * 口袋整段挂在钮的正上方抬起来（这是"就在按钮上方"那一口气）；真正横移到面板
   * 正中只发生在丝最细的那几十毫秒里 —— 用 easeIn 让它前段几乎不动、最后一瞬被
   * 抽过去，断丝（t=.496）之前就已经落在面板正中，之后只长大不挪位。
   */
  let cx = lerp(m.bx, pcx, easeIn(seg(t, 0.34, 0.48)))
  /*
   * 夹取按**袋宽**算（不是丝宽）：要让整只口袋都不越过条的两头，材料才不会被
   * blob 盒子在右边竖着切掉一截。
   */
  const half = w / 2
  cx = Math.min(Math.max(cx, m.bl + 6 + half), m.bl + m.bw - 6 - half)

  /*
   * 丝宽的上界交给场模型（fieldBridge）：丝是两形状之间被拉出来的连接体，它有多宽只取决于间隙。两个观测点 (gap 34 → nw 9)、(gap 42 → nw 5) 正好
   * 落在 (2k−gap)/2 上，k = 26 = 0.213 × 袋宽 122 —— 手写的腰宽本来就压在
   * 这条极限上。这里只做夹取：形变（收腰/抬离/抽长）照旧，腰不许比极限粗。gap ≤ 0（袋底贴着沿）时不夹，那是贴合态、没有"丝"。
   */
  const gap = Math.max(0, bt - botY)
  if (gap > 0) {
    const lim = neckLimit(gap, 122)
    if (nw > lim) nw = lim
  }

  const rect = { x: cx - w / 2, y: botY - h, w, h, r }
  const strand = botY < bt - 0.4 ? { nw, footY: bt } : null
  const on = t < PS_T.snap - 0.004
  return { w, h, botY, cx, nw, r, ss, rect, strand, on }
}

/* 渲染用的那一层：形状（psShape）+ 派生出四条路径和面料数值。几何自检直接吃 psShape，免得它再把公式抄一遍。 */
/** @param {number} t @param {Morph} m */
export function psGeom(t, m) {
  const PR = m.PR
  const bt = m.bt
  const pcx = PR.x + PR.w / 2
  const { rect, strand, on, ss, cx, botY } = psShape(t, m)
  const P = on ? pouchPaths(rect, strand, m.offPouch) : null
  const PA = on ? pouchPaths(rect, strand, { x: 0, y: 0 }) : null
  const pouch = P ? P.closed : ''
  const drop = on
    ? ''
    : roundRectD(rect.x, rect.y, rect.w, rect.h, rect.r, (/** @type {number} */ x, /** @type {number} */ y) =>
        p2(x, y, m.offDrop),
      )
  const dropAbs = on
    ? ''
    : roundRectD(rect.x, rect.y, rect.w, rect.h, rect.r, (/** @type {number} */ x, /** @type {number} */ y) =>
        p2(x, y, { x: 0, y: 0 }),
      )
  /*
   * 条的一整圈边：口袋挂着的时候，两只脚之间那段沿用 stroke-dasharray 挖掉 ——
   * 条沿在袋脚处是断开的，口袋那圈开口线接上去，整条边读起来是同一根线。
   */
  const base = capsuleOutline(m, { x: 0, y: 0 })
  let rimDash = ''
  if (on && PA) {
    const sl = Math.max(0.2, base.at(PA.xl))
    const sr = Math.max(sl + 0.2, base.at(PA.xr))
    rimDash = `${r2(sl)} ${r2(sr - sl)} ${r2(base.P + 40)}` // 最后一段给足余量，图案不会绕回来再画一遍
  }

  /* 料：口袋阶段只有条那层薄膜，断丝后按尺度加厚，t=1 正好长到面板自己的 .62，收尾把变量清掉退回 CSS 默认值，看不出跳。 */
  const sheetFill = PS_FILL_MIN + (0.62 - PS_FILL_MIN) * smooth(seg(t, 0.52, 1))
  /*
   * 边线与投影也跟着长出来：起手是一条几乎没有的线 + 极淡的影，t=1 正好是
   * CSS 里的默认（--ps-line .8 / --ps-sh 1）
   */
  const lineOp = 0.3 + 0.5 * smooth(seg(t, 0.52, 0.78))
  const shOp = 0.3 + 0.7 * smooth(seg(t, 0.56, 0.9))
  const dropRimOp = on ? 0 : Math.max(0, 1 - seg(t, PS_T.snap, PS_T.snap + 0.22))
  const blur = ss < 0.55 ? Math.min(6, (0.55 - ss) * 9) : 0

  /*
   * 内容过渡：旧内容先模糊，形状到位后新内容再清晰。
   * 断丝瞬间内容不能从 0 直接跳到 1，否则字看起来先于形状浮出。
   * 不透明度分两段：形状基本到位前只给 0.22 兜底（几乎不可见，避免 0 帧跳变），
   * 0.72 后再释放剩余 0.78，与形状成长的尾段对齐；blur 从 10px 退到 0。
   */
  const contentOp = on ? 0 : 0.22 * smooth(seg(t, 0.52, 0.68)) + 0.78 * smooth(seg(t, 0.72, 0.94))
  const contentBlur = on ? 0 : 10 * (1 - smooth(seg(t, 0.52, 0.88)))

  return {
    on,
    ss,
    rim: PA ? PA.open : '', // 口袋那圈（开口，底边不画）
    rimBase: base.d, // 条的一整圈
    rimDash, // 口袋挂着时把两只脚之间那段沿挖掉
    pouch,
    drop,
    dropAbs,
    dx: cx - pcx, // 内容横向跟着口袋走
    dy: botY - (PR.y + PR.h), // 纵向同理
    blur,
    contentBlur,
    sheetFill,
    lineOp,
    shOp,
    pouchTop: rect.y,
    pouchH: Math.max(4, bt - rect.y),
    dropRimOp,
    contentOp,
  }
}
