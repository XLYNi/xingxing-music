
import { neckLimit } from './fieldBridge.js'

/* 融球转场 —— 不是"条边上叠一个包"，是**条自己的那圈轮廓被从角上拽出去**。

   参考片（画心人 · 液态玻璃）逐帧量出来的机制：
   1) 角的圆角先被顶软；2) 这段弧整个被拉出去成一个口袋 —— 它的一边是控件侧壁的
      **直线延续**，另一边是一道**凹圆角**（腰）；3) 口袋被抽细成丝，丝把口袋
      **抽成目标面板的宽高比**；4) 断，条那圈轮廓在同一帧就复原；5) 断下来那块
      不是"玻璃珠"，是**目标面板的等比缩小版**（内容一开始就在里面），它在
      **原地**长大、摊开。全程只有一条描边、一块料。

   对应到这条胶囊（r = h/2，没有真正的"角"，只有左端圆头）：
   - 圆头的上弧就是那个"角"：它被拉出去，成为口袋的外肩（与条侧壁切线连续）；
   - 口袋的内侧是一道凹腰，落在条的上沿上；
   - 所以鼓起来的是条自己的边：A（左壁中点）与 P2（腰的上沿脚）两处都切线连续，
     整圈轮廓一笔画完，中间没有任何一条直边横穿过去。

   时间表（入场）：0–.20 角上拉出浅口袋（缓入，先是一点点软）/ .20–.38 抽腰 /
   .38–.50 头被抽成"小号面板" / .50 断开（条当帧复原）/ .50–1 原地长成整屏。
   形变只占三分之一，长大+显影占三分之二，且长大后段才猛冲（缓入）。
   退场不另写关键帧：同一函数把 t 从 1 跑到 0，就是逐帧倒放。 */

import { K, capsuleD, roundRectD } from './liquidPath.js'
import { clamp01, lerp, seg, easeIn, easeOut, easeInOut, r2 } from './liquidMath.js'

/* 时间表按参考片真实节奏排（原片 0.25× 慢放，折算真实约 2.5s，这里 .82s 等比例压）：
   起鼓要"从无到有"地慢慢来（缓入），中段抽口袋、末段断颈。 */
const T = { hump: 0.2, pull: 0.38, stretch: 0.44, snap: 0.5, settle: 0.522 }

/* 密度跟着"可见尺寸"走，不跟时间走 —— 越大越实、越小越清（Apple 口径）。
   实测约束：条本身几乎透明（条内 RGB ≈ 壁纸 +2），它靠边线和折射成立，不靠填充。
   所以"口袋/水珠"这一段只能是一层薄膜（3%），否则立刻读成一块比条白得多的
   纸片；面料（sheet）从种子 0.10 一路长到整屏 0.80。
   整屏只到 0.80 而不是实色：页面不隐藏，由 sheet 自己那层 blur(56px) 磨砂把它糊掉
   （见 ui-liquid.css 的 .stage-sheet，用户明确要求保留磨砂），料不必压成实白，
   壁纸的色块还能从磨砂里透上来。0.80 是 2026-11-25 实测定的：0.70 时底下深色专辑
   封面会从歌词区左侧透成一团灰黑污迹，0.80 配 56px 扩散才把它摊平。 */
// 口袋/水珠那层固定薄膜料（与条内 RGB 只差 3%，见上方注释）
const BLOB_FILL = 0.03
const fillOf = (w, h) =>
  0.1 + 0.7 * Math.pow(clamp01((Math.max(w, h) - 150) / 520), 1.5)

/* 坐标格式化：off 是给 blob 用的局部原点（它的 clip 坐标以自身盒子为原点） */
const fmt = (off) => (x, y) => `${r2(x - off.x)} ${r2(y - off.y)}`
const ZERO = { x: 0, y: 0 }

/* 条那圈胶囊与圆角矩形：与播放设置弹层共用，见 ui/liquidPath.js */

/* ------------------------------------------------- 喉头：一块"整窗等比缩小"的面板
   注意"头"不是一开始就等比缩放 —— 参考片里它先是**一个扁圆的口袋**（宽而浅），
   被丝抽着长高、最后才变成面板那个比例。所以 w/h 分开给：
   .12 44×14（浅口袋）/ .25 54×22（收口成袋）/ .35 113×76（= 面板的等比缩小版）。
   左缘一路压在条左壁 x=bl 上 —— 口袋的"外侧"就是条侧壁的**直线延续**，
   0 时刻它才收回到圆头顶点，于是 t→0 正好退化成标准胶囊。 */
function headAt(t, g) {
  const capx = g.bl + g.R
  const seedS = g.bh / g.ih
  const seedW = seedS * g.iw
  const seedH = seedS * g.ih
  /* 断颈那一帧，水珠离条沿 22px —— 那就是"丝"被抽断的位置。
     种子盒子和口袋最后一下**严格重合**，所以两头必须用同一个值，否则断颈跳。 */
  const seedRoom = 30
  /* 说明：建成形状时头的左壁是钉在 x = bl（条的最左切线）上的，
     所以 cx 在这里只影响"脖子的位置"，不影响左壁 —— 别再拿它当左缘用了 */
  const cxPeak = capx + 34
  if (t >= T.snap) {
    // 断开之后头立刻缩回圆头里（一个渲染帧的量，条当帧复原）
    const k = seg(t, T.snap, T.settle)
    return {
      w: lerp(seedW, 0, k), h: lerp(seedH, 0, k),
      room: lerp(seedRoom, 0, k),
      cx: lerp(cxPeak, capx, k),
      seedS, seedW, seedH, seedRoom,
    }
  }
  const cx = lerp(capx, cxPeak, easeOut(seg(t, 0, T.pull)))
  let w, h, room
  if (t >= T.pull) {
    /* 抽丝期分两段（这是参考片里最关键的一拍）：
       pull–stretch：袋子先"收成一团窄的"（52×62 → 58×68，比面板瘦），
                      离沿 20px —— 这 20px 就是那根丝的高度；
       stretch–snap：**丝把这一团抽成目标面板的宽高比**（58×68 → 113×76），
                      快到只在两三个渲染帧里完成，然后才断。
       之前直接从 104×46 抽到 113×76，袋子一直是"宽而扁的牌子"，窄不下来。 */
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

/* ------------------------------------------------------------------ 时间 → 形状 */
export function stageGeom(t, g) {
  const head = headAt(t, g)
  const capx = g.bl + g.R
  const Ah = { x: g.bl, y: g.bt + g.R }

  const w = head.w
  const h = head.h
  /* 头的左壁永远压在条的最左那根切线（x = bl）上 —— 参考片里口袋的**外侧面
     就是控件侧壁的直线延续**，不是"一条独立的包贴在沿上"。这样左壁从角色弧
     的极左点竖直向上，跟胶囊相切，中间不会冒出任何"肩/翼/尖" */
  const hx = g.bl
  const hy2 = g.bt - head.room // 头底
  const hx2 = hx + w
  const hy = hy2 - h
  /* 圆角也跟着"口袋 → 面板"走：口袋期是 min/2（圆口袋），断颈时收到 0.34*min
     —— 那个值正好等于面板种子的圆角，交接无缝 */
  /* 顶部圆角用**椭圆半径**（横向、纵向分开给）：
     - 刚鼓起来（bShape=0）时 hrx = w/2、hry = h：左右两端切线竖直、顶点切线水平，
       整个顶就是一段连续半椭圆拱 —— 这才是"条自己的边被顶出去"该有的样子；
     - 到断颈那一下（bShape=1）两个方向都收到 0.34×min，正好等于面板种子的圆角。
     原来只给一个圆形半径 min(w,h)/2，宽口袋上会剩一条 50 多像素的平顶 + 两段竖墙，
     读成"一块圆角牌子坐在沿上"。 */
  const bShape = seg(t, T.hump, T.snap)
  const hr = Math.min(w, h) * lerp(0.5, 0.34, seg(t, T.hump, T.snap))
  const hrx = lerp(w / 2, hr, bShape)
  const hry = lerp(h, hr, bShape)

  /* 脖子宽（**占头宽的比例**）：口袋期是"宽喉"（nwf=1，nx 正好落在头右缘，
     也就是那条凹腰；形状连续）；随后收成一根 14px 左右的丝。丝的位置贴着
     外侧壁（hx = bl），所以不管袋子被抽多宽，丝始终是十几像素 —— 这就是
     "袋子挂在条外沿上、下面全是空气"的那个形状。 */
  let nwf
  if (t < T.hump) nwf = 1
  else if (t < T.pull) nwf = lerp(1, 0.16, easeInOut(seg(t, T.hump, T.pull)))
  else nwf = lerp(0.16, 0.11, seg(t, T.pull, T.snap))
  /* 丝宽改由场模型给出（§16）：尺度取头的**有效曲率半径**
     ρ = (w²/4 + h²)/(2h) —— 这只看"从壁面升起的那道拱"有多弯，既不是头宽也不是头高。
     k 由 stage 自己的观测点反解：room=30 时丝 15.4 → 2k=60.8，中段 ρ≈35.7 → kRatio≈0.85。
     所以这一版在场语言里成立、观感与手写口径重合（实测差异 ≤1px，见 §16）。
     而 room 一旦超过 2k，丝自动断 —— 这是手写 nwf 永远做不到的事。 */
  const rho = (w * w / 4 + h * h) / (2 * h)
  let nw = Math.min(w * nwf, neckLimit(head.room, rho, 0.85))
  /* 拗口的切点要留在头右下圆角**开始之前**至少 4px，而且**必须先给它预留凹腰的
     宽度**（nx + fr 都不能越过 brX），否则 fr 会被夹成 0 —— 凹腰整个消失，
     一个圆角矩形坐在沿上，就是"牌子"（这是 863 那版没有腰的真因） */
  const frWant0 = lerp(4.5, 11, seg(t, T.pull - 0.06, T.snap))
  const nx = Math.min(hx + nw, hx2 - hrx - 4 - frWant0)

  /* 腰（凹圆角）：这个凹角是**吃进袋子右下角**的，脚的落点在条沿上。
     喇叭口的脚不能越过条的最左切线（x = bl），否则脚会跑到条外面去 ——
     所以 fr 必须小于丝的宽度（丝宽 = nx - bl）。 */
  const frWant = Math.min(frWant0, Math.max(0, nw - 6))
  let fr = Math.max(0, Math.min(frWant, h * 0.5, Math.max(0, hx2 - hrx - 4 - nx)))
  const bYf = g.bt - fr          // 凹角顶
  const hasThread = hy2 < bYf - 8 // 离沿超过 8px 才算"丝"；只差 1-2px 仍按口袋画
  /* 凹角的脚：口袋期就在右壁根部（凹角吃进壁的底角）；抽丝期落在丝的右壁上 */
  const footX = (hasThread ? nx : hx2) - fr
  const wallX = hasThread ? nx : hx2

  /* 外肩：P0 = 头左下 → A。hx 在口袋期从圆头顶点滑到条左壁（=bl），所以
     外肩从"圆头那段弧"渐渐变成"条侧壁的直线延续" —— 这正是参考片里
     "角被拉出去后一侧是侧壁延续"的由来。t=0 时 P1/P2 正好是圆头的控制点，
     首帧就是标准胶囊，不会抖一下。 */
  const sail = clamp01(t / T.pull)
  const d2 = Math.max(6, Math.min(72, Ah.y - 14 - hy2))
  const P1 = { x: Math.max(hx - K * g.R * (1 - sail), g.bl), y: hy2 + d2 * sail }

  /* 断颈那一帧，条上不该留任何残端 —— 参考片里"断"和"条复原"是同一帧的事，
     所以口袋的料和那道拱在 snap 之后**直接不画**（不是缩成 0） */
  const on = w > 0.8 && t < T.snap - 0.004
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
    // 3) 袋底右半边 + 右下圆角（只在"抽丝"期画：那时袋底悬在空中，必须有底边；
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
    // 5) 头顶：椭圆拱已经由 hrx/hry 给足，这里只补中间那段平顶余量（不再额外起拱，
    //    否则拱上加拱会出现一个"小肩"台阶）
    if (hx2 - hrx - (hx + hrx) > 6) {
      d += `L${p(hx + hrx, hy)}`
    }
    d += `C${p(hx + hrx - K * hrx, hy)} ${p(hx, hy + hry - K * hry)} ${p(hx, hy + hry)}`
    // 6) 头左壁下行 → 外肩（与条侧壁切线连续）
    d += `L${p(hx, hy2)}`
    d += `C${p(P1.x, P1.y)} ${p(g.bl, Ah.y - K * g.R)} ${p(Ah.x, Ah.y)}`
    return d
  }

  /* blob 的盒子固定在"最大那一下"（seed 尺寸的头 + 余量），静止不随帧变，
     免得每帧都让材质重算位移图 */
  const box = {
    x: g.bl - 12,
    y: g.bt - (head.seedH + 44),
    w: head.seedW + 56,
    h: head.seedH + 44 + g.R + 8,
  }
  const lobeAbs = build(fmt(ZERO))
  const lobeLoc = build(fmt(box))

  const tailFor = (p) => [
    `L${p(g.bl, g.bt + g.bh - g.R)}`,
    `C${p(g.bl, g.bt + g.bh - g.R + K * g.R)} ${p(g.bl + g.R - K * g.R, g.bt + g.bh)} ${p(g.bl + g.R, g.bt + g.bh)}`,
    `L${p(g.bl + g.bw - g.R, g.bt + g.bh)}`,
    `C${p(g.bl + g.bw - g.R + K * g.R, g.bt + g.bh)} ${p(g.bl + g.bw, g.bt + g.bh - g.R + K * g.R)} ${p(g.bl + g.bw, g.bt + g.bh - g.R)}`,
    `L${p(g.bl + g.bw, g.bt + g.R)}`,
    `C${p(g.bl + g.bw, g.bt + g.R - K * g.R)} ${p(g.bl + g.bw - g.R + K * g.R, g.bt)} ${p(g.bl + g.bw - g.R, g.bt)}`,
    `L${p(footX, g.bt)}`,
    'Z',
  ].join('')

  // 条的一整圈轮廓：从腰的脚 P2 出发，绕鼓包一圈落到 A，再顺着条身走完其余三边
  const pAbs = fmt(ZERO)
  const arch = on ? `M${pAbs(footX, g.bt)}` + lobeAbs + `L${pAbs(Ah.x, Ah.y)}` : ''
  const rim = on ? arch + tailFor(pAbs) : capsuleD(g, pAbs)

  // 鼓包那块料：从 P2 绕到 A，再沿圆头**上弧**回到顶点、沿上沿回到 P2。
  // 这条闭环整个落在"条的料之外"（唯一贴着的是圆头那段弧），所以不会叠色。
  const capCloser = (p) => [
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
  /* 种子的中心必须和"口袋最后那一下"严格对齐：口袋的左壁钉在 x = bl（条的最左切线），
     所以种子的左缘也要落在 bl 上 —— 用圆头圆心 (bl + R) 会让水珠在断颈这一帧
     横跳 18px。 */
  const seedCx = g.bl + head.seedW / 2
  const seedCy = g.bt - head.seedRoom - head.seedH / 2
  const rect = t < T.snap
    ? { x: hx, y: hy, w, h }
    : {
        x: lerp(seedCx, g.iw / 2, e) - (ss * g.iw) / 2,
        y: lerp(seedCy, g.ih / 2, e) - (ss * g.ih) / 2,
        w: ss * g.iw,
        h: ss * g.ih,
      }
  /* 面料的密度：只按尺寸走。页面不隐藏，靠 .stage-sheet 的 blur 磨砂把它糊掉，
     不需要把料压成实白（那样壁纸也就没了）。 */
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
    blob: blobLocal,
    box,
    /* 料的梯度必须**锚在口袋自己身上**，不能锚在固定的盒子上：
       盒子是"最大那一下"（166 高），口袋只有 30 多高，锚盒子的话口袋顶上
       落在渐变 50% 之外 —— 高光根本不在口袋上，鼓包就永远是平的 */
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
    shadowLobe: null,
    shadowSheet: t < T.snap ? null : sheet,
  }
}

/* ---------------------------------------------------------- 把这一帧写到元素上 */
export function applyStageFrame(els, t, g) {
  const s = stageGeom(t, g)
  if (import.meta.env.DEV) window.__stageShot = s
  const tone = els.tone || '255, 255, 255'

  if (els.blob) {
    const box = s.box
    if (els.blobWrap) {
      els.blobWrap.style.left = `${r2(box.x)}px`
      els.blobWrap.style.top = `${r2(box.y)}px`
      els.blobWrap.style.width = `${r2(box.w)}px`
      els.blobWrap.style.height = `${r2(box.h)}px`
      /* 鼓包的料**只到条的上沿为止**：条身里那半截整块切掉，交给条自己的料去接。
         不切的话，薄料叠在条的角上会亮出一块月牙，读成"贴在条前面的另一张纸"。 */
      const cut = s.on ? Math.max(0, Math.round(box.y + box.h - g.bt)) : 0
      els.blobWrap.style.clipPath = cut > 0 ? `inset(0 0 ${cut}px 0)` : 'none'
    }
    els.blob.style.clipPath = s.on ? `path("${s.blob}")` : 'inset(0 100% 100% 0)'
    // 料是 CSS 里的一条透光梯度，这里只给密度参数，别整条 background 覆盖掉
    els.blob.style.setProperty('--bf', s.on ? String(r2(s.blobFill)) : '0')
    const bf = s.on ? s.blobFill : 0
    els.blob.style.setProperty('--b1', String(r2(bf + 0.10)))
    els.blob.style.setProperty('--b2', String(r2(bf + 0.01)))
    els.blob.style.setProperty('--b3', String(r2(Math.max(0, bf - 0.02))))
    els.blob.style.setProperty('--bt', s.on ? `${r2(s.pouchTop)}px` : '0px')
    els.blob.style.setProperty('--bh', s.on ? `${r2(s.pouchFillH)}px` : '100%')
    if (els.blob.style.background) els.blob.style.background = ''
  }
  if (els.rim) els.rim.setAttribute('d', s.rim)
  // 参考片里整圈轮廓**只有一条边**：那道拱不再单独叠一条描边（叠两条会出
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
  if (els.shLobe) {
    els.shLobe.setAttribute('d', s.shadowLobe || 'M0 0 L0 0 Z')
    els.shLobe.style.opacity = s.shadowLobe ? '1' : '0'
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
