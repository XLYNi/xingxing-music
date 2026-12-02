# tools/probe —— 本项目的验收脚本

这些脚本都不是业务代码，是「改动前后到底有没有变」的度量工具。全部通过 CDP 连到正在跑的 dev 实例（`127.0.0.1:9222`，页面必须含 `5173`），
输出图片/JSON 一律落在 `_probe/`（该目录已 gitignore，属本机产物）。

先决条件：`npm run dev` 开着，Electron 带 `--remote-debugging-port=9222` 启动。
也可以直接跑 `npm run test:visual`：脚本会自启 Vite/Electron，用隔离数据目录种一首 `Smoke Tone`，再执行下面的基线。

## 像素级：静态基线

```powershell
node tools/probe/baseline.mjs _probe/baseline      # 改前拍一份
# 改代码……
node tools/probe/baseline.mjs _probe/after         # 改后再拍
node tools/probe/compare.mjs _probe/baseline _probe/after
```

`baseline.mjs` 的 10 个状态：浅色 7 个——s1 本地曲库 / s2 播放页 / s3 收起后 / s4 设置 / s5 队列 / s6 回库页 / s7 网易云；
深色 3 个——d1 本地曲库 / d2 播放页 / d3 设置页。
它做了四件让结果可比的事：开跑先选一首本地曲目并暂停播放、强制归位到「本地曲库」、连拍两张 hash 相同才落盘、
深色通过设置页真实切换（只改 `html[data-theme]` 不会更新壁纸 shader）。
`s2` 会断言 `.stage-sheet` 与 `.stage-disc` 真的存在，且 hash 必须不同于 `s1`；`d1/d2/d3` 会断言 `data-theme` 与壁纸 `data-dark` 已切到深色。
`s7` 是远端内容（推荐位与封面异步加载），像素不可能稳定，**不要拿它的 MAE 当结论**，那个状态看下面的计算样式比对。

## 计算样式级：CSS 等价验收

```powershell
node tools/probe/computed.mjs _probe/a.json 网易云 light clear
node tools/probe/computed.mjs _probe/b.json 网易云 light clear
node tools/probe/computed-diff.mjs _probe/a.json _probe/b.json
```

参数：`<输出> [页面导航文字] [theme] [transparency]`。`theme` 取 `light|dark`，`transparency` 取 `clear|solid`；
两个都显式传，别只传一个——`data-*` 会残留在 `html` 上，漏传会把上一种状态带进下一张快照。
输出是每个选择器的全属性 `getComputedStyle` + rect。适合内容异步、像素必然抖动的页面（例如网易云），也适合验证「删规则、合规则」这类只该改变量不该改结果的改动。
`DIFF = 0` 才算过。

## CSS 静态分析

```powershell
node tools/probe/css-shadow.mjs          # 报告死规则 / 部分遮蔽（只读）
node tools/probe/css-dup.mjs             # 选择器+声明体逐字相同的重复块（实测 0 命中）
node tools/probe/css-dead-sweep.mjs      # 批量删除（dry run；--write 真删；--only-full 只删整条死的）
node tools/probe/css-split-groups.mjs    # 把组规则拆成单选择器规则（dry run；--write 真拆）
node tools/probe/css-merge-dup.mjs       # 同一选择器的多条规则合并成一条（--watch 只出观察名单）
node tools/probe/sel-style-snapshot.mjs  # 逐元素样式快照（某选择器命中的每个元素、只取相关属性）
node tools/probe/sel-style-diff.mjs      # 两份逐元素快照比对，DIFF=0 才算等价
```

判死口径：**同选择器字符串 = 同特异性，后写必胜**，所以后置规则按**属性名**写过就算死，值不同也算；
先写 `!important`、后写不带的则不判死（后者赢不了）。`css-shadow.mjs` 只算顶层规则，`@media` 里的遮蔽关系受条件约束，不碰。

分批与验收：先用 `--only-full` 删整条死规则，验一遍；再不带开关删单条声明，再验一遍。
验收用「像素基线 6 状态 MAE=0」+「四态计算样式 DIFF=0」双轨（`light|dark` × `clear|solid`）。
2026-11-25 实测：整条 126 条、单声明 550 条，两轨全 0。

**组规则的坑（踩过）**：`A, B { prop: x }` 删一条声明会同时影响 A 和 B。
若只有 A 被更晚的同选择器规则覆盖、B 没有，整条删掉会把 B 唯一生效的那份样式一起带走 —— 像素基线能查到（当时库页 0.511、解析器还在 `.scenario-card.tone-*` 上误删了渐变）。
所以删除器按**组内交集**判定：只有每个选择器都各自被覆盖，才算死。交集之外的先 `css-split-groups.mjs` 拆成单选择器规则再扫，拆分不改变任何选择器的相对级联顺序，属渲染零变化的重构。

## 重复选择器合并（去重）

三层 `styles → ui-v2 → ui-liquid` 叠出来的后果是：同一个选择器在三个文件里各写一段（各写不同属性），
全站 157 组重复。死声明清完之后，剩下的重复不是冗余，是"同一块砖被拆成三片放在三个文件里"。

```powershell
node tools/probe/css-merge-dup.mjs            # 报告：哪些组能合、哪些有风险
node tools/probe/css-merge-dup.mjs --watch    # 只生成统一观察名单 _probe/watch-plan.json
node tools/probe/css-merge-dup.mjs --write    # 只合无风险的组
```

合并口径：把组内各处的声明追加到**最后一处出现的那条规则**的 `}` 之前，其它几处删掉（原地不动选择器头，
上面描述性的注释留得住）。级联上"越晚越强"，所以被合并的声明只会变强、不会变弱。

曾经必须跳过的两组（其中一条已被证伪，留教训）：

- **简写 vs 长写**：`padding` 和 `padding-bottom` 属性名不同、抢同一个结果，一挪位置长写就反超简写
  （实测 `.body` 的 `padding-bottom` 从 0 变 92px，整页内容上移 46px）。顺序保全口径上线后这类也能合。
- **主题层（原判"必须跳过"，实为误判）**：早先看到 dark 态 `--lg-line` 从 .42 变 .16，判成"深浅两套对调"。
  真因是采集侧：`region-fp` 只设一次 `data-theme`，React 随后把属性重置回自身状态，
  于是"深色"那一张其实是浅色，两份数据根本不同态。采集前重钉属性并回读之后，主题层合并实测 0 差异
  （`html[data-theme=dark]` 靠特密度取胜，与书写顺序无关，body 拼接不会翻盘）。

顺序保全合并（本工具的最终口径）：目标规则**原地不动**，把它的 body 换成"按级联顺序拼接的多段 body"
（先出现的文件在前），目标规则里原有的声明仍在最后。简写/长写、同族声明的先后关系原样保留，
赢家不变——所以简写长写那类组也能合进来。

组规则 `A, B {…}` 不受这套口径保护（单选择器判定会连坐 B），先拆再合：

```powershell
node tools/probe/css-split-groups.mjs --all --write   # 拆掉所有组规则（各选择器一条独立规则，位置不变）
node tools/probe/css-merge-dup.mjs --write            # 再合
node tools/probe/css-merge-dup.mjs --all --write      # 连"有风险"组一起合（实测也安全）
```

2026-11-26 实测四轮叠加，重复选择器组**彻底清零**：157 → 127（顺序保全首轮）→ 拆 83 条组规则 → 44 → 49，
`css-merge-dup.mjs` 报"顶层重复选择器组 = 0"。合并会把同一属性在同一规则里留成多份（后者胜，渲染不变），
随后 `css-dead-sweep.mjs --write` 收掉全死规则，`css-shadow.mjs` 回到 DEAD=0 / PARTIAL=0。

验收：全页全属性指纹（`region-fp.mjs` 传 `0 0 1113 751`）七态（库页浅 / 库页深 / 队列 / 设置 /
网易云 / 浅色实底 / 深色通透）逐属性 diff 全 0；同一份观察名单的 `sel-style-snapshot.mjs ... _probe/watch-plan.json`
五态 DIFF 全 0；四态计算样式 DIFF=0。**A/B 必须在同一个窗口里来回换文件**——重启 Electron 会让 CSS 视口
从 1113.33 变成 1116，几何类属性（width / inline-size / transform-origin）集体假差异。

⚠️ 像素基线不可用于验收 reload 类改动：**同一版 CSS 只做一次 reload，六态 MAE 就有 1.69**（比被测差异大四倍），
0.4 左右的残余是渲染相位噪声，不是样式变化。判断真假要看全属性指纹。

## 死类名清扫（永不命中的规则）

前两个工具的判定都是「写了但被覆盖」，这个判的是「写了但根本选不到元素」——两回事，后者才是纯垃圾。

```powershell
node tools/probe/css-dead-classes.mjs              # 报告死类名与待删规则
node tools/probe/css-dead-classes.mjs --write      # 真删
node tools/probe/css-dead-classes.mjs --keep=a,b   # 人工豁免
```

判定口径：六个 CSS 文件里的类名 × `src / electron / public / index.html` 全部代码文本，代码侧字面零提及的算死。
必须豁免两类「看不见但活着」的类名：

- **前缀插值**：`tone-${tone}` 这种模板拼出来的类名，代码里永远搜不到 `tone-radio`。工具按「前缀以 `-` 结尾且紧跟 `${`」自动豁免。
- **后缀/中间插值**：`x-${y}-tag` 拆开的族，自动识别不了，要 `--keep=` 手动挡。

两个必须知道的坑：

- **区间不能退到行首**：`from` 必须落在上一条规则右括号之后。退到行首会把上一条的 `}` 一起切掉，实测五个文件花括号全失衡（当次改动已整体回滚）。
- **`@media`/`@supports` 里的规则一样要查**：只扫顶层会漏，工具已递归进块内查（块本身不动）。

2026-11-26 实测：40 个零提及类名里有 7 个是 `tone-*` 动态族（保留），`discover-*` 19 个是下线页面的残留，
其余 18 个单件（`lg-canvas` / `glass-canvas` / `queue-row` / `set-seg` / `bar-next` 等）无任何静态或拼接来源。
共删 66 条规则、类名从 330 降到 298；同窗口 A/B 四态全属性指纹逐属性 0 差异。

## 运行态巡检

```powershell
node tools/probe/audit.mjs        # 逐个侧栏页翻一遍，收集 console.error / warning / 未捕获异常
node tools/probe/func-sweep.mjs   # 搜索 / 队列 / 歌词弹层 / 主题 / 播放控制，边点边收错误
node tools/probe/smoke-ps.mjs     # 播放设置弹层：开 → Esc 关 → 再开 → 点遮罩空白处关
```

这三个只做无破坏操作：不删歌单、不删文件、不退出登录。

## 时序：钉帧 vs 真实连拍

```powershell
node tools/probe/cap4.mjs '0.62,0.7,0.85,0.95'   # 钉帧：直接调 window.__stagePaint(t)
node tools/probe/live-burst.mjs                   # 真实点封面后连拍 26 帧到 _probe/live/
```

两者验的东西不一样：钉帧只驱动自定义 `paint`（GL 那条时间轴），CSS 过渡（sheet 透明度、内容模糊）不会跟着走，
所以钉帧只能验形状与几何，**不能**用它判断 sheet 该多透。真实连拍才是用户看到的时序。

## 图层定位：这团东西到底是谁画的

```powershell
node tools/probe/gl-toggle.mjs       # 隐藏 z 极大的 GL 画布，看剩下的东西还在不在
node tools/probe/shadow-toggle.mjs   # 隐藏 .stage-shadow（整屏投影 SVG）
node tools/probe/hide-tour.mjs       # 逐层 hide .stage-sheet / .stage / .stage-blob / .stage-bar-rim
node tools/probe/blob-bisect.mjs     # 对候选节点逐个 visibility:hidden，量区域平均亮度
node tools/probe/backdrop-toggle.mjs # 关键一招：把 sheet 背景改纯白 / 关掉 backdrop-filter
```

`backdrop-toggle.mjs` 是判「污迹是不是这层玻璃自己采样出来的」最省事的一招：把 `backgroundColor` 换成纯白后污迹消失，
就说明它来自 `backdrop-filter` 采到的**下层内容**，不是多出来的图层 —— 别再继续找"多余的元素"。

## 材质参数与性能

```powershell
node tools/probe/bf-perf.mjs         # 换不同 backdrop-filter 半径，量转场期间 rAF 帧间隔
```

实测结论：整屏 `backdrop-filter` 半径从 26px 加到 56px，转场帧间隔 avg/p95 都是 14.4ms 不变
（Chromium 会先降采样再模糊），所以"加大扩散半径"在这个项目里是零代价的调参手段。

## 已知坑

- 探针按文字定位侧栏项（`.side-nav .nav-item`），别用坐标——播放条坐标会落到歌单行上把播放切歌。
- 切页**别用 CDP 鼠标事件**打 `.nav-item` 中心：踩过"`nav` 返回 true 但页面没切"（子元素把事件吞了），快照就抓错页。
  `sel-style-snapshot.mjs` 改用 `el.click()`，并且打完把当前 `active` 页打出来，一眼能看出是否切成功。
- `backdrop-toggle.mjs` 那种「改 inline style」的手法要配 `!important`，否则会被每帧写回的样式盖掉。
- 前后对照的观察名单必须**前后同一份**：名单变了，比对里就是一堆 `undefined`（不是样式差异）。
  名单统一由 `css-merge-dup.mjs --watch` 从改动前的 CSS 生成，两份快照都传同一个路径。
- 点 `.bar-info` 后约 400ms 才会挂载 `.stage-sheet`，等不够会拍到「没打开」。
- 钉帧（驱动自定义 `paint`）只重绘 GL，CSS 过渡不会走完；钉帧截图里看到的半透明 sheet 是假象。
- 抓底图是异步的，必须轮询 `window.__stageGL.bg === true` 再钉帧。
- CSS 热更新后的 1~2 秒里有过渡动画在跑（`box-shadow`、`grid` 列宽都会动），这时拍的快照会带假差异；脚本默认等 4.2 秒，跨版本比对照样建议手拍两次同版本确认本底噪声。
- `.stage-sheet` 的背景色**是 JS 每帧写进去的**（`src/ui/liquidStage.js` 的 `fillOf` → `els.sheet.style.backgroundColor`），CSS 里那条 `background` 只是首帧兜底。只改 CSS 会发现计算样式没变——要改得改 `fillOf`。
- 改 `data-theme` 属性不等于切了深色主题：`--surface` 之类会在下一帧被 JS 覆写；要看深色就用应用自己的主题开关。同理，探针里对元素写 inline style 时，先确认它不会被 JS 每帧覆盖（sheet 的 `backgroundColor` 就会被覆盖，必须用 `!important` 的注入样式或直接改代码）。
- `s7-netease` 同版本连拍的 MAE 本底就有 2~4（远端封面异步换图），别把它当回归信号。
- 想量某块区域的亮度，PowerShell 里 `System.Drawing` + `Bitmap.GetPixel` 就够；注意截图是 1670×1127 设备像素、CSS 视口是 1113×751（dpr 1.5），换算错了会量到别的地方。
- 删掉未使用的导出、想在像素上做 A/B 时，不要用 `git stash`（会触发 CSS 热重载过渡）。改成「先把新文件 `Copy-Item` 备份到 `_probe/_jsk/`，再 `git checkout <旧提交> -- 目标文件`，抓完基线再拷回来」——两次快照之间没有过渡在跑。
- 全站样式指纹（每元素全 longhand 值压 hash）不能当证据：同版本连拍本底 DIFF≈1201（元素数抖动、popover 动画、`data-*` 残留）。要证明"删规则渲染无变化"，只有像素基线 + 计算样式四态两条路。

## 结构对账（不靠肉眼）

```powershell
node tools/probe/css-var-class-audit.mjs   # A：CSS 里 var() 引用了从未定义的变量；B：代码里用了但 CSS 没有的类名
node tools/probe/ipc-audit.mjs             # 扫 electron/*.cjs 全量 register，对账 preload 暴露 vs main 注册
node tools/probe/q-prop.mjs ".soft-btn" "transition,transition-duration"   # 读某选择器的计算值
```

`css-var-class-audit.mjs` 是本轮最值钱的一次检查：它揪出 `--ios-dur-tap` 全项目未定义，
而 `.soft-btn` 拿它当 `transition` 的 transform 时长 → 整条 `transition` 声明被判非法丢弃，
实测 `transition-duration: 0s`，按压/悬停完全没有过渡。**未定义变量不一定只在"颜色变淡"这种小地方露馅，
它会连坐整条声明。** B 向剩下的多是假阳性：`bar-scrub` / `bar-vol` 是传给 `LiquidSlider` 的 className 钩子
（真正给样式的是 `.lq-slider`），`ps-eq` 是行标记，`row-slot-empty` 实测 26px 宽（与 `.row-play` 差 2px，无可见错位）。

## 耐久与独立浮窗

```powershell
node tools/probe/stage-cycle.mjs 3          # 反复开合封面页转场，统计 console 错误并核对 bar 复位
node tools/probe/desktop-lyrics-check.mjs   # 打开桌面歌词浮窗（独立 BrowserWindow），抓它的首帧再关掉
```

桌面歌词是独立 target（`file://…/electron/desktop-lyrics.html`），主窗口的审计和指纹**都覆盖不到它**，
必须用这个脚本单抓。关闭走 `desktop-lyrics-close` → 主进程 `destroy()`，脚本关完会复核 target 数归 0。

## 媒体特性 / 窗口尺寸（不用真的缩窗口）

```powershell
node tools/probe/responsive-check.mjs   # 模拟 prefers-reduced-motion:reduce + 900×600 / 860×560 视口
node tools/probe/scheme-thumb.mjs       # 模拟系统配色浅/深，验证"应用内颜色不受系统配色驱动"
```

`Emulation.setDeviceMetricsOverride` 能让媒体查询按**模拟视口**求值（`matchMedia` 也是真的），
截完记得 `Emulation.clearDeviceMetricsOverride`。三个坑：

1. **后加载文件会静默吃掉窄窗覆盖**：`functional-layer.css` 最后加载且写死 `.side-nav{width:212px}`，
   把 `ui-v2.css` 里 `@media (max-width:980px){.side-nav{width:64px}}` 完全盖掉 →
   窄窗下标签被 `display:none` 藏了、宽度却还是 212px，看起来像"半塌"的坏版式。
   修法是把宽度改成变量 `width: var(--side-nav-w, 212px)`，窄窗里只改 `--side-nav-w`。
2. **同权重压不住后加载的同选择器**：`.side-nav .nav-group-label{display:block}` 在 `ui-liquid.css` 里，
   窄窗想隐藏必须提一档特异性（`html .side-nav .nav-group-label`），光靠 `display:none` 写在 `ui-v2.css` 里没用。
3. **媒体查询里的选择器可能早就指向不存在的 DOM**：`.bar-volume input[type="range"]` 想收音量滑杆，
   但音量滑杆是 `LiquidSlider`（`.lq-slider`），不是 `input` → 规则永不命中，窄窗里滑杆照样挤着走带键。
   改选择器前先确认 `src/**.jsx` 里真的还有这个类名。

## 桌面歌词浮窗（独立 HTML，不在 React 里）

```powershell
node tools/probe/lyrics-theme.mjs        # 注入假数据：浅/深两套 + 超长句，核对字号与配色
node tools/probe/lyrics-live-theme.mjs   # 真实链路：点条上按钮打开 → 设置页切深浅 → 看浮窗跟不跟
```

浮窗是 `electron/desktop-lyrics.html`，独立 BrowserWindow、独立 preload，**读不到应用里的 `data-theme`**。
主题由主窗口推数据时带上（`useLyrics` 的 payload 增加 `theme`），浮窗收到后写 `html[data-theme]`。
两个坑：

- 只调 `electronAPI.desktopLyricsOpen()` 打开，React 里的 `desktopLyrics` 不会翻成 true → 推送 effect 不触发，
  浮窗拿到的是上一轮缓存（可能没有 `theme` 字段）→ 显示成深色。**必须点条上的真按钮**才是真实链路。
- 老缓存里没有 `theme` 时不要硬刷默认深色，保持当前配色（`if (d.theme)` 才写）。
- 关窗按钮别用 `document.querySelectorAll('.bar-icon-btn')` 里带 `.on` 的那个找：`.on` 不止歌词一个按钮有。

长句不截断：`.cur` 从 24px 逐档降到 15px 直到 `scrollWidth <= clientWidth`，装不下才走 ellipsis；
窗口可拖边改大小，`resize` 后 80ms 重新量一次。

## 高 DPI（100% / 150% / 200%）

```powershell
node tools/probe/dpi-check.mjs                                                    # 只能看布局，border 量不准（见坑）
Get-Process electron | Stop-Process -Force                                       # 真测必须重启并强制缩放
Start-Process "$p\node_modules\electron\dist\electron.exe" -ArgumentList '.','--remote-debugging-port=9222','--force-device-scale-factor=2' -WorkingDirectory $p
```

- **`Emulation.setDeviceMetricsOverride` 改不出真实的 border 贴像素**：它换布局视口，但 `getComputedStyle` 的
  `border-*-width` 仍跟着**物理屏 dpr**（本机 1.5）走，四档 dsf 全都报 `0.666667px`，会把"高 DPI 没问题"误判成"细线一直偏细"。
  真机结论只能靠 `--force-device-scale-factor` 重启拿：100% → `1px`(1 设备像素)、150% → `0.666667px`(恰好 1 设备像素)、200% → `1px`(2 设备像素)。
- 因此 1px 声明在三档下都是实线、不发虚；200% 下会显得略粗（2 设备像素），这是 1px CSS 的固有代价，
  想改就得给边框上 `0.5px` 一类按 dpr 分支的写法，代价是 150% 下细到 0.75 设备像素反而发灰——不值。
- 量"被截断"别只看 `text-overflow: ellipsis`：`.bar-progress.no-duration` 右侧那个 `…` 是**时长未知占位**，
  不是文字被裁；要判真假得看 `scrollWidth > clientWidth`，并且分清 `no-duration` 这个状态类。
