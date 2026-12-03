import { neckLimit } from './fieldBridge.js'

/*
 * 融球转场：条自身的轮廓从角上被拽出去，形成口袋与丝，而不是在条边叠一个包。
 *
 * 基准动效的机制：
 * 1. 角的圆角先被顶软；
 * 2. 这段弧被拉出去成口袋：一边是控件侧壁的直线延续，另一边是凹圆角（腰）；
 * 3. 口袋被抽细成丝，丝把口袋抽成目标面板的宽高比；
 * 4. 断丝，条的外轮廓在同一帧复原；
 * 5. 断下来的部分是目标面板的等比缩小版（内容已在其中），原地长大、摊开。
 *
 * 全程只有一条描边、一块料。对应到这条胶囊（r = h/2，没有真正的角，只有左端圆头）：
 * - 圆头的上弧就是那个“角”，被拉出去后成为口袋的外肩，与条侧壁切线连续；
 * - 口袋内侧是一道凹腰，落在条的上沿上；
 * - 鼓起来的是条自己的边：A（左壁中点）与 P2（腰的上沿脚）两处都切线连续，
 *   整圈轮廓一笔画完，中间没有直边横穿。
 *
 * 入场时间表：0–.20 角上拉出浅口袋（缓入）；.20–.38 抽腰；
 * .38–.50 头抽成小号面板；.50 断丝（条当帧复原）；.50–1 原地长成整屏。
 * 形变占三分之一，长大与显影占三分之二，且长大后段才加速。退场不另写关键帧：
 * 同一函数把 t 从 1 跑到 0，就是逐帧倒放。
 */

import { K, capsuleD, roundRectD } from './liquidPath.js'
import { clamp01, lerp, seg, easeIn, easeOut, easeInOut, r2 } from './liquidMath.js'

/* 时间表按基准动效节奏折算：起鼓缓入、中段抽口袋、末段断颈，整体约 .82s。 */
const T = { hump: 0.2, pull: 0.38, stretch: 0.44, snap: 0.5, settle: 0.522 }

/* 封面根单层料的形状参数；时间表仍共用 T。 */
const COVER = {
  humpW: 56,
  humpH: 34,
  pullW: 64,
  pullH: 58,
  pullRoot: 42,
  stretchW: 84,
  stretchH: 80,
  stretchRoot: 22,
}

/*
 * 密度按可见尺寸变化，不按时间：越大越实、越小越清（Apple 口径）。
 * 播放条本身近乎透明（条内 RGB 约等于壁纸 +2），靠边线与折射成立，不靠填充。
 * 因此「口袋 / 水珠」只能是一层薄膜（3%），否则会读成比条更白的纸片；
 * 面料从种子 0.10 长到整屏 0.48。整屏不做到实色，由 sheet 的 blur(38px)
 * 磨砂糊掉内容，保留壁纸通透感，同时压住歌词区左侧的深色封面。
 * 0.48 与 38px 搭配时既有玻璃感，也不至于透成脏污。
 */
// 口袋/水珠那层固定薄膜料（与条内 RGB 只差 3%，见上方注释）
const BLOB_FILL = 0.03
/** @typedef {{ bl: number, bt: number, bw: number, bh: number, R: number, iw: number, ih: number, coverCx?: number }} StageGeom */
/** @typedef {(x: number, y: number) => string} PathFn */
/** @typedef {{
 *   sheet?: HTMLElement | null,
 *   blobWrap?: HTMLElement | null,
 *   blob?: HTMLElement | null,
 *   rim?: SVGPathElement | null,
 *   sRim?: SVGPathElement | null,
 *   archRim?: SVGPathElement | null,
 *   shSheet?: SVGPathElement | null,
 *   content?: { style: CSSStyleDeclaration } | null,
 *   tone?: string,
 * }} StageEls */
/** @param {number} w @param {number} h */
const fillOf = (w, h) => 0.1 + 0.38 * Math.pow(clamp01((Math.max(w, h) - 150) / 520), 1.5)

/* 坐标格式化：off 是给 blob 用的局部原点（它的 clip 坐标以自身盒子为原点） */
/** @param {{ x: number, y: number }} off @returns {PathFn} */
const fmt = (off) => (x, y) => `${r2(x - off.x)} ${r2(y - off.y)}`
/** @type {{ x: number, y: number }} */
const ZERO = { x: 0, y: 0 }

/* 条那圈胶囊与圆角矩形：与播放设置弹层共用，见 ui/liquidPath.js */

/*
 * ------------------------------------------------- 喉头：一块"整窗等比缩小"的面板
 * 注意"头"不是一开始就等比缩放 —— 基准动效里它先是**一个扁圆的口袋**（宽而浅），被丝抽着长高、最后才变成面板那个比例。所以 w/h 分开给：.12 44×14（浅口袋）/ .25
 * 54×22（收口成袋）/ .35 113×76（= 面板的等比缩小版）。左缘一路压在条左壁 x=bl 上 —— 口袋的"外侧"就是条侧壁的**直线延续**，0 时刻它才收回到圆头顶点，于是 t→0
 * 正好退化成标准胶囊。
 */
/** @param {number} t @param {StageGeom} g */
function headAt(t, g) {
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
function coverLiftGeom(t, g) {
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

/* ------------------------------------------------------------------ 时间 → 形状 */
/** @param {number} t @param {StageGeom} g */
export function stageGeom(t, g) {
  /* 0–0.50：封面根单层料接管；0.50 之后完全回到原种子/面板逻辑。 */
  if (Number.isFinite(g.coverCx) && t < T.snap) {
    const cover = coverLiftGeom(t, g)
    if (cover.on || t < T.hump) return cover
  }
  const head = headAt(t, g)
  const capx = g.bl + g.R
  const Ah = { x: g.bl, y: g.bt + g.R }

  const w = head.w
  const h = head.h
  /*
   * 头的左壁永远压在条的最左那根切线（x = bl）上 —— 基准动效里口袋的**外侧面
   * 就是控件侧壁的直线延续**，不是"一条独立的包贴在沿上"。这样左壁从角色弧
   * 的极左点竖直向上，跟胶囊相切，中间不会冒出任何"肩/翼/尖"
   */
  const hx = g.bl
  const hy2 = g.bt - head.room // 头底
  const hx2 = hx + w
  const hy = hy2 - h
  /*
   * 顶部圆角使用椭圆半径（横向、纵向分别给）：
   * - 刚鼓起（bShape=0）时 hrx=w/2、hry=h，左右切线竖直、顶点切线水平，
   *   顶边是一段连续半椭圆拱，符合「条自身的边被顶出去」的形态；
   * - 到断颈（bShape=1）时两个方向都收到 0.34×min，与面板种子圆角一致。
   * 只给圆形半径会在宽口袋上留下平顶与两段竖墙，读起来像一块圆角牌子。
   */
  const bShape = seg(t, T.hump, T.snap)
  const hr = Math.min(w, h) * lerp(0.5, 0.34, seg(t, T.hump, T.snap))
  const hrx = lerp(w / 2, hr, bShape)
  const hry = lerp(h, hr, bShape)

  /*
   * 脖子宽（**占头宽的比例**）：口袋期是"宽喉"（nwf=1，nx 正好落在头右缘，也就是那条凹腰；形状连续）；随后收成一根 14px 左右的丝。丝的位置贴着
   * 外侧壁（hx = bl），所以不管袋子被抽多宽，丝始终是十几像素 —— 这就是
   * "袋子挂在条外沿上、下面全是空气"的那个形状。
   */
  let nwf
  if (t < T.hump) nwf = 1
  else if (t < T.pull) nwf = lerp(1, 0.16, easeInOut(seg(t, T.hump, T.pull)))
  else nwf = lerp(0.16, 0.11, seg(t, T.pull, T.snap))
  /*
   * 丝宽由场模型给出：尺度取头部的**有效曲率半径**
   * ρ = (w²/4 + h²)/(2h) —— 只看"从壁面升起的那道拱"有多弯，既不是头宽也不是头高。
   * k 由 stage 自己的观测点反解：room=30 时丝 15.4 → 2k=60.8，中段
   * ρ≈35.7 → kRatio≈0.85。room 一旦超过 2k，丝自动断 —— 固定比例的 nwf 做不到这件事。
   */
  const rho = ((w * w) / 4 + h * h) / (2 * h)
  let nw = Math.min(w * nwf, neckLimit(head.room, rho, 0.85))
  /*
   * 拗口的切点要留在头右下圆角**开始之前**至少 4px，而且**必须先给它预留凹腰的
   * 宽度**（nx + fr 都不能越过 brX），否则 fr 会被夹成 0 —— 凹腰整个消失，
   * 只剩一个圆角矩形坐在沿上，就是"牌子"。
   */
  const frWant0 = lerp(4.5, 11, seg(t, T.pull - 0.06, T.snap))
  const nx = Math.min(hx + nw, hx2 - hrx - 4 - frWant0)

  /*
   * 腰（凹圆角）：这个凹角是**吃进袋子右下角**的，脚的落点在条沿上。喇叭口的脚不能越过条的最左切线（x = bl），否则脚会跑到条外面去 ——
   * 所以 fr 必须小于丝的宽度（丝宽 = nx - bl）。
   */
  const frWant = Math.min(frWant0, Math.max(0, nw - 6))
  let fr = Math.max(0, Math.min(frWant, h * 0.5, Math.max(0, hx2 - hrx - 4 - nx)))
  const bYf = g.bt - fr // 凹角顶
  const hasThread = hy2 < bYf - 8 // 离沿超过 8px 才算"丝"；只差 1-2px 仍按口袋画
  /* 凹角的脚：口袋期就在右壁根部（凹角吃进壁的底角）；抽丝期落在丝的右壁上 */
  const footX = (hasThread ? nx : hx2) - fr
  const wallX = hasThread ? nx : hx2

  /*
   * 外肩：P0 = 头左下 → A。hx 在口袋期从圆头顶点滑到条左壁（=bl），所以
   * 外肩从"圆头那段弧"渐渐变成"条侧壁的直线延续" —— 这正是基准动效里
   * "角被拉出去后一侧是侧壁延续"的由来。t=0 时 正好是圆头的控制点，首帧就是标准胶囊，不会抖一下。
   */
  const sail = clamp01(t / T.pull)
  const d2 = Math.max(6, Math.min(72, Ah.y - 14 - hy2))
  const P1 = { x: Math.max(hx - K * g.R * (1 - sail), g.bl), y: hy2 + d2 * sail }

  /* 断颈那一帧，条上不该留任何残端 —— 基准动效里"断"和"条复原"是同一帧的事，所以口袋的料和那道拱在 snap 之后**直接不画**（不是缩成 0） */
  const on = w > 0.8 && t < T.snap - 0.004
  /** @param {PathFn} p */
  const build = (p) => {
    if (!on) return ''
    const kf = K * fr
    let d = ''
    // 1) 凹腰：条的上沿 (footX, bt) → 竖直切线 (wallX, bYf)
    //    控制点必须落在 footX 的**右侧**（footX + kf）：从沿上直接往右上翻起来。
    //    写 footX - kf 会让曲线先沿沿往左兜一点点再翻上来 —— 那 2px 的回头就是
    //    接缝上那个"小钩子 / 小尖"，浅壁纸下一眼就脏。
    if (fr >= 0.6) d += `C${p(footX + kf, g.bt)} ${p(wallX, bYf + kf)} ${p(wallX, bYf)}`
    else d += `L${p(wallX, bYf)}`
    // 2) 有丝：丝的右壁 + 脖顶凹角（这个凹角要够大才读得成"沙漏腰"）
    let bottomY = bYf
    if (hasThread) {
      const cr = Math.min(9, Math.max(0, hy2 - bYf - 1))
      if (cr >= 0.8) {
        d += `L${p(nx, hy2 - cr)}`
        d += `C${p(nx, hy2 - cr + K * cr)} ${p(nx + cr - K * cr, hy2)} ${p(nx + cr, hy2)}`
      } else {
        d += `L${p(nx, hy2)}`
      }
      bottomY = hy2
    }
    // 3) 袋底右半边 + 右下圆角（只在"抽丝"期画：那时袋底悬在空中，必须有底边
    //    口袋期袋底就是条的上沿，多画一条横边会变成"台阶/钩子"）
    if (hasThread) {
      const hrB = Math.min(hr, Math.max(0, bottomY - hy) * 0.9)
      const brX = hx2 - hrB
      if (brX > nx) {
        d += `L${p(brX, bottomY)}`
        d += `C${p(brX + K * hrB, bottomY)} ${p(hx2, bottomY - hrB + K * hrB)} ${p(hx2, bottomY - hrB)}`
      }
    }
    // 4) 头右壁上行 + 右上圆角（椭圆半径）
    d += `L${p(hx2, hy + hry)}`
    d += `C${p(hx2, hy + hry - K * hry)} ${p(hx2 - hrx + K * hrx, hy)} ${p(hx2 - hrx, hy)}`
    // 5) 头顶：椭圆拱已经由 hrx/hry 给足，这里只补中间那段平顶余量（不再额外起拱，否则拱上加拱会出现一个"小肩"台阶）
    if (hx2 - hrx - (hx + hrx) > 6) {
      d += `L${p(hx + hrx, hy)}`
    }
    d += `C${p(hx + hrx - K * hrx, hy)} ${p(hx, hy + hry - K * hry)} ${p(hx, hy + hry)}`
    // 6) 头左壁下行 → 外肩（与条侧壁切线连续）
    d += `L${p(hx, hy2)}`
    d += `C${p(P1.x, P1.y)} ${p(g.bl, Ah.y - K * g.R)} ${p(Ah.x, Ah.y)}`
    return d
  }

  /* blob 的盒子固定在"最大那一下"（seed 尺寸的头 + 余量），静止不随帧变，免得每帧都让材质重算位移图 */
  const box = {
    x: g.bl - 12,
    y: g.bt - (head.seedH + 44),
    w: head.seedW + 56,
    h: head.seedH + 44 + g.R + 8,
  }
  const lobeAbs = build(fmt(ZERO))
  const lobeLoc = build(fmt(box))

  /** @param {PathFn} p */
  const tailFor = (p) =>
    [
      `L${p(g.bl, g.bt + g.bh - g.R)}`,
      `C${p(g.bl, g.bt + g.bh - g.R + K * g.R)} ${p(g.bl + g.R - K * g.R, g.bt + g.bh)} ${p(g.bl + g.R, g.bt + g.bh)}`,
      `L${p(g.bl + g.bw - g.R, g.bt + g.bh)}`,
      `C${p(g.bl + g.bw - g.R + K * g.R, g.bt + g.bh)} ${p(g.bl + g.bw, g.bt + g.bh - g.R + K * g.R)} ${p(g.bl + g.bw, g.bt + g.bh - g.R)}`,
      `L${p(g.bl + g.bw, g.bt + g.R)}`,
      `C${p(g.bl + g.bw, g.bt + g.R - K * g.R)} ${p(g.bl + g.bw - g.R + K * g.R, g.bt)} ${p(g.bl + g.bw - g.R, g.bt)}`,
      `L${p(footX, g.bt)}`,
      'Z',
    ].join('')

  // 条的一整圈轮廓：从腰的脚 出发，绕鼓包一圈落到 A，再顺着条身走完其余三边
  const pAbs = fmt(ZERO)
  const arch = on ? `M${pAbs(footX, g.bt)}` + lobeAbs + `L${pAbs(Ah.x, Ah.y)}` : ''
  const rim = on ? arch + tailFor(pAbs) : capsuleD(g, pAbs)

  // 鼓包那块料：从 绕到 A，再沿圆头**上弧**回到顶点、沿上沿回到 P2。
  // 这条闭环整个落在"条的料之外"（唯一贴着的是圆头那段弧），所以不会叠色。
  /** @param {PathFn} p */
  const capCloser = (p) =>
    [
      `L${p(g.bl, g.bt + g.R)}`,
      `C${p(g.bl, g.bt + g.R - K * g.R)} ${p(capx - K * g.R, g.bt)} ${p(capx, g.bt)}`,
      `L${p(footX, g.bt)}`,
      'Z',
    ].join('')
  const blobLocal = on
    ? `M${fmt(box)(footX, g.bt)}` + lobeLoc + capCloser(fmt(box))
    : `M${fmt(box)(0, 0)} L${fmt(box)(0, 0)} Z`

  /* ---------------------------------------------------- 面板（种子 → 整屏） */
  const e = easeIn(seg(t, T.snap, 1))
  const ss = t < T.snap ? head.seedS : lerp(head.seedS, 1, e)
  // 种子 = 整窗按 seedS 等比缩小；它的左上角就钉在条左壁/袋底那个位置
  /*
   * 种子的中心必须和"口袋最后那一下"严格对齐：口袋的左壁钉在 x = bl（条的最左切线），所以种子的左缘也要落在 bl 上 —— 用圆头圆心 (bl + R) 会让水珠在断颈这一帧
   * 横跳 18px。
   */
  const seedCx = g.bl + head.seedW / 2
  const seedCy = g.bt - head.seedRoom - head.seedH / 2
  const rect =
    t < T.snap
      ? { x: hx, y: hy, w, h }
      : {
          x: lerp(seedCx, g.iw / 2, e) - (ss * g.iw) / 2,
          y: lerp(seedCy, g.ih / 2, e) - (ss * g.ih) / 2,
          w: ss * g.iw,
          h: ss * g.ih,
        }
  /* 面料的密度：只按尺寸走。页面不隐藏，靠 .stage-sheet 的 blur 磨砂把它糊掉，不需要把料压成实白（那样壁纸也就没了）。 */
  const fill = fillOf(rect.w, rect.h)
  const rr = t < T.snap ? hr : Math.min(rect.w, rect.h) * 0.34 * Math.pow(1 - e, 1.5)
  const sheet = roundRectD(rect.x, rect.y, rect.w, rect.h, rr, pAbs)

  // 内容：始终是"整窗等比缩小"，只靠 transform 摆进种子/面板里 —— 不淡入。
  // 早段字小到自成模糊，长大过程中自己变清，这就是 materialize，不用另加一层滤镜。
  const contentT = t < T.snap ? null : `translate(${r2(rect.x)}px, ${r2(rect.y)}px) scale(${r2(ss)})`
  const blur = ss > 0.02 ? Math.min(40, (1.1 * (1 - seg(t, T.snap, 0.8))) / ss) : 0

  return {
    on,
    rim,
    arch,
    /* 料面渐变要跟着当前轮廓的顶/底走，不能固定锚在条上。
       断丝后轮廓回到胶囊，渐变顶抬高一倍条高，让条面恢复接近静止态。 */
    top: t < T.snap ? hy : g.bt - g.bh,
    bottom: g.bt + g.bh,
    blob: blobLocal,
    box,
    /*
     * 料的梯度必须**锚在口袋自己身上**，不能锚在固定的盒子上：盒子是"最大那一下"（166 高），口袋只有 30 多高，锚盒子的话口袋顶上
     * 落在渐变 50% 之外 —— 高光根本不在口袋上，鼓包就永远是平的
     */
    pouchTop: hy - box.y,
    pouchFillH: Math.max(4, g.bt - hy + 3),
    sheet,
    rect,
    sheetFill: fill,
    blobFill: on ? BLOB_FILL : 0,
    sheetOpacity: t < T.snap ? 0 : 1,
    dropRim: (t < T.snap ? 0 : 1) * Math.max(0, 1 - seg(e, 0, 0.4)),
    contentOpacity: t < T.snap ? 0 : 1,
    contentT,
    contentBlur: ss < 0.86 ? blur : 0,
    // 影子：鼓包不落影 —— 它和条是同一块料，中间不该有影；面板/种子才落
    shadowSheet: t < T.snap ? null : sheet,
  }
}

/* ---------------------------------------------------------- 把这一帧写到元素上 */
/** @param {StageEls} els @param {number} t @param {StageGeom} g */
export function applyStageFrame(els, t, g) {
  const s = stageGeom(t, g)
  if (import.meta.env.DEV) window.__stageShot = s
  const tone = els.tone || '255, 255, 255'

  if (els.blob) {
    /* 单层料：blob 不再是“口袋里那块独立的料”，而是整条 + 鼓包共用的一条
       rim。它固定铺满视口，靠 clip-path 裁出条与鼓包；条自身背景在转场期
       让位（见 CSS），所以看到的只有这一层连续玻璃。 */
    if (els.blobWrap) {
      els.blobWrap.style.left = '0'
      els.blobWrap.style.top = '0'
      els.blobWrap.style.width = '100vw'
      els.blobWrap.style.height = '100vh'
      els.blobWrap.style.clipPath = 'none'
      els.blobWrap.style.setProperty('--stage-bt', `${g.bt}px`)
      els.blobWrap.style.setProperty('--stage-bh', `${g.bh}px`)
      els.blobWrap.style.setProperty('--stage-top', `${r2(s.top)}px`)
      els.blobWrap.style.setProperty('--stage-h', `${r2(Math.max(1, s.bottom - s.top))}px`)
    }
    els.blob.style.clipPath = `path("${s.rim}")`
    if (els.blob.style.background) els.blob.style.background = ''
  }
  if (els.rim) els.rim.setAttribute('d', s.rim)
  // 基准动效里整圈轮廓**只有一条边**：那道拱不再单独叠一条描边（叠两条会出
  // 虚线/双线，浅色壁纸上一眼就脏）。拱只是主轮廓 path 的一段，粗细明暗与条一致。
  if (els.archRim) els.archRim.setAttribute('d', 'M0 0 L0 0 Z')
  if (els.sRim) {
    els.sRim.setAttribute('d', s.sheet)
    els.sRim.style.opacity = String(r2(s.dropRim))
  }
  if (els.shSheet) {
    els.shSheet.setAttribute('d', s.shadowSheet || 'M0 0 L0 0 Z')
    els.shSheet.style.opacity = s.shadowSheet ? '1' : '0'
  }
  if (els.sheet) {
    els.sheet.style.clipPath = `path("${s.sheet}")`
    els.sheet.style.backgroundColor = `rgba(${tone}, ${r2(s.sheetFill)})`
    els.sheet.style.opacity = String(s.sheetOpacity)
  }
  if (els.content) {
    if (s.contentT) {
      els.content.style.transformOrigin = '0 0'
      els.content.style.transform = s.contentT
      els.content.style.opacity = String(s.contentOpacity)
      els.content.style.filter = s.contentBlur > 0.15 ? `blur(${r2(s.contentBlur)}px)` : 'none'
    } else {
      els.content.style.opacity = '0'
      els.content.style.filter = 'none'
    }
  }
}

export const STAGE_DUR = { in: 0.82, out: 0.66 }
