# tools/probe —— 本项目的验收脚本

这些脚本都不是业务代码，是「改动前后到底有没有变」的度量工具。全部通过 CDP 连到正在跑的 dev 实例（`127.0.0.1:9222`，页面必须含 `5173`），
输出图片/JSON 一律落在 `_probe/`（该目录已 gitignore，属本机产物）。

先决条件：`npm run dev` 开着，Electron 带 `--remote-debugging-port=9222` 启动。

## 像素级：静态基线

```powershell
node tools/probe/baseline.mjs _probe/baseline      # 改前拍一份
# 改代码……
node tools/probe/baseline.mjs _probe/after         # 改后再拍
node tools/probe/compare.mjs _probe/baseline _probe/after
```

`baseline.mjs` 的 7 个状态：s1 本地曲库 / s2 播放页 / s3 收起后 / s4 设置 / s5 队列 / s6 回库页 / s7 网易云。
它做了三件让结果可比的事：开跑先暂停播放、强制归位到「本地曲库」、连拍两张 hash 相同才落盘。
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
node tools/probe/css-shadow.mjs   # 同一选择器被后置同值规则完全覆盖 = 死规则
node tools/probe/css-dup.mjs      # 选择器+声明体逐字相同的重复块（实测 0 命中）
```

`css-shadow.mjs` 只算顶层规则，`@media` 里的遮蔽关系受条件约束，它不碰。它给出的是「候选」，删之前仍要用 `computed` 比对确认——同一选择器、同特异性、后写的确实覆盖先写的，才算死。

## 运行态巡检

```powershell
node tools/probe/audit.mjs        # 逐个侧栏页翻一遍，收集 console.error / warning / 未捕获异常
node tools/probe/func-sweep.mjs   # 搜索 / 队列 / 歌词弹层 / 主题 / 播放控制，边点边收错误
node tools/probe/smoke-ps.mjs     # 播放设置弹层：开 → Esc 关 → 再开 → 点遮罩空白处关
```

这三个只做无破坏操作：不删歌单、不删文件、不退出登录。

## 已知坑

- 探针按文字定位侧栏项（`.side-nav .nav-item`），别用坐标——播放条坐标会落到歌单行上把播放切歌。
- 点 `.bar-info` 后约 400ms 才会挂载 `.stage-sheet`，等不够会拍到「没打开」。
- 钉帧（驱动自定义 `paint`）只重绘 GL，CSS 过渡不会走完；钉帧截图里看到的半透明 sheet 是假象。
- 抓底图是异步的，必须轮询 `window.__stageGL.bg === true` 再钉帧。
- CSS 热更新后的 1~2 秒里有过渡动画在跑（`box-shadow`、`grid` 列宽都会动），这时拍的快照会带假差异；脚本默认等 4.2 秒，跨版本比对照样建议手拍两次同版本确认本底噪声。
