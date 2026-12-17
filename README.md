# 星星Music

本地 + 在线音乐播放器，Electron + React（Vite）桌面客户端，视觉为 iOS 液态玻璃（Liquid Glass）风格。
玻璃只用于功能层（导航、播放条、弹层、控件），内容层不叠玻璃。

## 开源与许可

- 本仓库自有代码以 MIT 许可发布，见 [`LICENSE`](LICENSE)；第三方依赖与音源边界见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。
- 仓库不包含 `CCNET.js` 与星海音源脚本。两份脚本的来源与再分发条款未核实，被 `.gitignore` 排除，也不在 MIT 许可范围内；打包前由 `scripts/fetch-lx-engines.cjs` 按锁定哈希从固定地址补齐（或本地自备），再经再分发许可闸门确认。
- 仓库不含任何账号 Cookie、登录态、播放数据或本机路径。QQ 音乐、网易云音乐、汽水音乐等第三方服务的账号、内容与接口使用，需遵守对应服务条款；本项目不授予任何音乐内容或第三方接口的再分发权。
- 本项目与上述第三方服务无隶属或官方背书关系。

## 开发

开发与 CI 的基线是 Node.js 24 LTS（`engines: >=24 <25`）。`.nvmrc` / `.node-version` 已锁定 24；本机质量门已在 Node.js 24.22.1 / npm 11.19.1 上跑通，与 `packageManager: npm@11.19.1` 一致。`npm run node:check` 会作为 test/typecheck/build/dev/dist 的前置检查，PATH 先命中 Node 22 时会直接失败，不会静默用错版本。`.npmrc` 同时开启 `engine-strict`。Agent 沙箱若仍先命中 Node 22，先在当前 PowerShell 前置系统 Node：

```powershell
$env:PATH = 'C:\Program Files\nodejs;' + $env:PATH
```

```bash
npm install
npm run start        # vite (5173) + 等端口就绪后启动 Electron
```

只启动其中一半：

```bash
npm run dev          # 仅渲染层
npm run electron     # 仅 Electron（需 5173 已在跑）
```

调试时可给 Electron 加 CDP：

```bash
node_modules/electron/dist/electron.exe . --remote-debugging-port=9222
```

## 检查

```bash
npm run lint         # src/electron/scripts/vite/tools/test；.ts 已接 TypeScript ESLint 解析器，CCNET.js 忽略
npm run test         # CSS 静态检查（组件裸 hex 必须为 0）+ lint + node:test + Vitest 组件测试
npm run test:ui      # 仅 Vitest（jsdom + Testing Library）
npm run test:coverage:core # c8 全量统计 electron/ 与 src/lib（未加载文件记 0%），阈值 lines 50 / funcs 61 / branches 70
npm run test:coverage:ui   # Vitest v8 覆盖率，统计组件/hooks/页面/App，阈值 lines 34 / stmts 34 / branches 58 / funcs 50
npm run test:coverage # 两套覆盖率门依次执行
npm run typecheck    # 严格检查 .ts；net/lib、src/lib、store/window、组件/hooks、页面/App 与全部 Electron .cjs 走 strict checkJs；最后跑 src/Electron 两道 strict 棘轮与显式 any 棘轮
npm run format:check # Prettier
npm run verify:lx    # 校验 CCNET 内置副本与已存在的运行副本、星海脚本的 SHA-256
npm run test:runtime # 自启 5173 + Electron 9222：刷新页面后巡检 11 页 console；已有 9222 时复用
npm run test:visual  # 自启 5173 + Electron 9222：CDP 固定基础视口 1080×722@1.5x，隔离曲库种 Smoke Tone，拍 37 个状态（曲库/舞台/设置/队列/四个在线音源页/播放设置/右键菜单/加入歌单/新建歌单/快捷键/窄窗/搜索/下载/歌单/历史/账号/深色四屏/960×600 与 1728×1080 极端视口/增强对比/强制配色/桌词明暗），并对照版本库视觉基线阻断回归
npm run test:a11y    # 自启 5173 + Electron 9222：注入 axe-core，对曲库/设置/搜索/队列/舞台/播放设置/右键菜单/强制配色/增强对比/桌面歌词（浅深）跑 WCAG 2.1 A/AA，并走一遍 18 个 Tab 落点的键盘动线；serious 与 critical 直接失败
npm run test:visual:update # 只生成 _probe/baseline 并打印差异摘要，不写版本库基线；用于审阅
npm run test:visual:approve # 显式批准 _probe/baseline 写入本地基线 tools/probe/visual-baseline.json
npm run vendor:check # 校验两份第三方音源脚本的 SHA-256 与 any 排除名单同源，且 electron/lx 下新增 .js 必须显式入锁（npm test 已串上）
npm run vendor:update # 确认上游升级后重写 tools/vendor/vendor-lock.json
npm run stats        # 统计 src / electron / test / CSS 的文件数与行数，文档里的规模数字以它为准
npm run smoke        # Vite + 真实 Electron：启动/音频/托盘 + 曲库双击点歌 + 关窗收托盘 + 托盘显隐
npm run dist         # 先按锁定哈希补齐并校验 LX 脚本，再过再分发许可闸门，再 build + electron-builder；本地确认授权后设对应 ACK 环境变量
npm run check        # test + format:check + typecheck + build + test:a11y
```

> 根目录再出现同名旧 CSS/JS 副本会被 `npm run test` 拦截；组件 CSS 再写裸十六进制颜色也会被拦截（颜色只能定义在 `src/design/tokens.css`）。`dist`/`dist:dir` 会先运行 `node scripts/fetch-lx-engines.cjs`：启用的 LX 内核缺少内置副本时按锁定地址下载并校验固定 SHA-256；内置副本哈希不符、或未设置对应 ACK 时许可闸门会拒绝打包。
>
> CSS 分层现状：`src` 下 39 个 CSS、约 9300 行（`src/legacy` 33 个 + `src/design` 6 个；规模数字以 `npm run stats` 为准），统一由 `src/design/layers.css` 固定为 `legacy.styles → legacy.v2 → legacy.liquid → tokens → content → functional → a11y → overrides`。历史三代 `styles` / `ui-v2` / `ui-liquid` 已收口到顶层 `legacy` 的三个次层里，对外顶层层数从 8 降到 6；次层顺序与原来的层序完全等价，因此像素输出不变。`css-architecture-check` 会拦住未归层规则、私自新增层和裸 `z-index`。后续只允许把规则迁出 `legacy`，不再往里加新时代。
>
> 自动化覆盖不到真实账号与网络：QQ / 网易 / 汽水登录态、VIP 音质、落雪取流、Wallpaper Engine 导入和更新包，按 `docs/手测清单-在线链路.md` 发版前手工走一遍。
>
> CI（windows-latest，顶层权限 `contents: read`）的 verify job 跑 `test`、`test:coverage`、`format:check`、`typecheck`、`audit:prod`、`build`、Electron smoke 与自启式 `test:runtime`，失败时把日志作为 `verify-failure-logs` artifact 上传；独立的 `visual` job 在 verify 之后跑 `test:visual`，按 CDP 固定视口重拍 37 个状态并对照 runner 侧审批的 `tools/probe/visual-baseline-ci.json`（本地默认仍用 `tools/probe/visual-baseline.json`，可用 `XINGXING_VISUAL_BASELINE` 切换），回归即阻断（宽高比容差 2%，全局 MAE ≤ 2.5 且块级最大通道差 ≤ 40），截图走 `visual-baseline-*` artifact，同时跑 `test:a11y`（axe 对 12 个具名状态 + 浅/深歌词 2 态 + 1 条键盘动线跑 WCAG 2.1 A/AA，serious/critical 即失败），失败日志走 `visual-failure-logs`；更新本地基线必须先 `test:visual:update` 审阅摘要，再 `test:visual:approve` 显式写入，单跑 `--update` 不会覆盖基线；CI 基线由 `Update CI Visual Baseline` 工作流在 runner 上重拍并提交（提交说明含 `[update-ci-baseline]` 或手动触发）。单独的 `report-failure` job 不检出仓库、不执行仓库脚本，只在自己的作业级 `contents: write` 权限下下载失败日志并把尾部摘要回传成提交评论。Release 工作流（`.github/workflows/release.yml`）在 `npm ci` 后跑 `test`、`format:check`、`typecheck`、`audit:prod`，再以已确认的再分发 ACK 执行 `npm run dist -- --publish never` 并上传安装包与便携版。
>
> 覆盖率门槛是「防回退」而不是「已覆盖」：core 门用 c8 `--all` 把 `electron/**` 与 `src/lib/**` 全部文件（含未被测试加载的）按 0% 计入，当前实测 lines 53.47% / branches 72.24% / funcs 65.36%；UI 门只统计 `src/components`、`src/hooks`、`src/pages`、`src/ui` 与 `App.jsx`，当前实测 lines 39.33% / branches 61.76% / funcs 52.9%。阈值取实测值下方的整点，只保证不倒退；新增测试后可逐步上调。两套口径都不包含桌面歌词窗口与 Electron 端到端路径。
>
> 对比度判定：a11y 门不再靠 axe 的 `color-contrast`（玻璃叠壁纸时它只报 incomplete）。`tools/probe/a11y-contrast.mjs` 在每个状态把文字改成透明后抓一帧，按框内真实合成底色（10/90 分位取更差者）算 WCAG 比值：功能层（侧栏 / 标题栏 / 播放条 / 分段控件 / 浮层 / 右键菜单 / 播放设置）低于 AA（4.5，大字 3.0）直接失败（`contrast-unreadable`），内容层（`.content` 保持 `background: transparent`，文字直接压壁纸或封面图）只进台账不阻断——要让内容层稳定达标必须给它加 material 底色，属于视觉改版，不在质量门里静默做。未达 AA 的内容层条目全量列出台账；强制配色态跳过像素判定（UA 在绘制期整体替换作者色，采样只会得到 1:1 假失败）。

> 已知质量门禁边界：`src/hooks/**` 与 `electron/**` 已启用类型感知的 `no-floating-promises` / `no-misused-promises`；其余文件仍是 recommended 规则。`.tsx` 没有接入 TypeScript ESLint 解析器，`electron/lx/CCNET.js`（第三方生成文件）不参与 lint 与类型门，两份第三方音源脚本的「没被动过」由 `tools/vendor/vendor-lock.json` 的 SHA-256 字节锁保证，electron/lx 目录新增 .js 不入锁即失败，且 check 已包含 test:a11y（`npm run vendor:check`，`npm test` 已串上）；TypeScript 严格覆盖 `audioQuality.ts`/`prefs.ts`/`timeStore.ts`，`.js/.jsx/.cjs` 由 `tsconfig.check.json` 做语法/模块解析，`electron/net`、`electron/lib` 与 `src/lib` 纯模块由 `tsconfig.checkjs.json` 做 strict `checkJs`，`electron/store` 与 `electron/window` 的 7 个核心文件由 `tsconfig.checkjs-store.json` 覆盖，全部 `electron/**/*.cjs` 再由 `tsconfig.checkjs-electron.json` 做全量 strict 棘轮，`src/components/**/*.jsx`、`src/hooks/**/*.js`、`src/pages/**/*.jsx` 与 `src/App.jsx` 及其导入的 `src/ui` 依赖由 `tsconfig.checkjs-ui.json` 覆盖。`tsconfig.strict-ui.json` 对 `src` 全量开启 strict，`typecheck:strict` 用 `typecheck-strict-baseline.json` 锁定 0 条诊断；`typecheck:any` 用 `typecheck-any-baseline.json` 锁定 0 行显式 any（0 个文件），两道棘轮都只能保持或减少，新增文件、新增诊断或新增 any 即失败，不能用 `@ts-nocheck` 绕过。共享边界（`EntryCard`/`ScenarioCard`/`AccountCard`/`PlayerBar`/`PlayerSettingsPopover`/`TrackRow`/`SettingsGroup`/`PlaybackArea` 与 `useSystemMedia`）已全部补具名 props 类型；`src/types/electronApi.d.ts` 用 `ElectronFlatApi` 交集逐方法声明 preload 契约，`window.electronAPI` 的命名空间形状由 `ElectronRawApi` 描述，不再用 `Record<string, CallableFunction>` 动态字典。通过 lint/typecheck 不等于全仓类型安全，详见 `TYPECHECK.md`。

> 汽水试听策略：当前接受上游只返回 30/60 秒 `preview` 文件，按试听段从 0 播放，不跨源补整首；开通 VIP 后上游若返回完整文件，现有链路会自然播放整首，不需要改代码。下载链路会保留 `preview` 标记，避免把试听文件误当完整版。
>
> 下载重试：单次下载内 QQ / 网易 / 落雪失败后按 5 次重新取流并逐档回退，汽水 7 次；业务性无源、无版权、未登录和本地磁盘/重命名错误不重试，每次重试使用新的 `.part` 临时文件，失败或取消会清理残留。跨重启的未完成下载只持久化最小字段；主进程把确定性业务失败标记为 `definitive`，渲染层直接摘除该任务，可恢复失败（断网、超时等）累计 2 次后也不再自动续跑。

> 落雪聚合音质：设置页只暴露“标准 / 高品质 / 无损”，主进程分别映射为 `128k / 320k / flac`；第三方脚本可能降级返回，不能把“请求无损”当成实际文件规格。CCNET 返回的酷我直链会先读音频头部核对真实格式/码率，不符合同样回退官方 `convert_url`；官方返回的实际码率/编码也会复核。两段都不达标时直接拒绝并回滚当前设置，不再显示与实际文件不符的档位。落雪聚合只接受完整音频：官方网易的 `freeTrialInfo`/`size`、QQ 官方及 CCNET/星海的 URL，都会先按实际时长或文件体积判断，明显短于曲目时长的直接跳过并继续找完整源；三个官方入口仍按各自账号权益决定是否返回试听。
>
> 落雪双引擎：CCNET（当前内置 3.7.0）仍是主源；星海 3.2.23 默认启用，只在主源取流失败时调用，运行时不直连远程脚本。CCNET 运行时副本与星海一样放 userData 的 `lx/CCNET.js`，首次启动优先从 `electron/lx/CCNET.js` 内置副本复制并校验固定 SHA-256；若安装包未带该文件，则从锁定 commit 的 jsDelivr 地址下载并校验固定 SHA-256 后落盘。运行目录里若残留与当前锁定哈希不一致的脚本、且没有生效的签名覆盖，启动预热会用内置副本原位修复（内置副本缺失时走同样的锁定下载），再进入哈希校验；打包后 asar 只读，更新只改 userData 副本，不改安装包。星海脚本默认随安装包放在 `electron/lx/xinghai-music-sourcev3.2.23.js`，首次启动复制到 userData 的 `lx/xinghai-music-sourcev3.2.23.js`；若安装包未带该文件，才从锁定直链下载、校验固定 SHA-256 后落盘，之后只读本地副本，不自动追新。下载失败只影响备用源，不影响主源。启动时后台预热会确保这两个脚本存在（缺失时复制/下载一次），不初始化子进程、不请求星海接口。`XINGXING_LX_SECONDARY=0` 可强制关闭，`XINGXING_LX_SECONDARY_SCRIPT` 仍可覆盖星海路径。星海脚本不纳入版本库（`.gitignore` 忽略），但会在确认授权后随安装包分发；两个引擎各自独立 utilityProcess、独立哈希校验与崩溃状态。星海单次取流 6s，超时后再试一次，给首次换 token 的冷启动留余量；第二引擎返回的 URL 也会读音频头部核对实际格式/码率，不达标就拒绝，不再按请求档位冒充实际规格。设置页可手动检查两引擎更新：CCNET 读 GitHub 提交与 jsDelivr 文件，星海解析 `vers.php` 标准版段落。检查只显示版本、哈希和原始下载链接，不下载、不替换、不执行新脚本；需要更新时复制链接，核对版本与 SHA-256 后手动处理；不做后台静默替换。
>
> 自定义音源：设置 → 自定义音源 可导入 LX Music 兼容的 `.js` 脚本。导入时只保存到 `userData/lx/custom-engines` 并做语法检查，不执行脚本，默认不启用；手动启用后作为 CCNET 之后、星海之前的补充源，仍要求完整音频并按实际码率验收。自定义脚本只接入取流，不新增搜索平台，歌词仍走官方/QQ 兜底。自定义脚本没有发布方签名，导入时记录 SHA-256，运行前按同一份字节校验；脚本在独立 utilityProcess 中运行，进程内再套独立 realm 的 vm 门面（不注入任何宿主对象），不能读取用户文件，但仍可访问公网，只应导入可信脚本。最多保存 8 个，可随时停用或删除；启用时加载失败会自动回退到停用。

> 当前环境的 npm 镜像（npmmirror）没有实现 audit 接口，`npm audit` 会返回 404/`NOT_IMPLEMENTED`；这不是依赖有漏洞，需换官方 registry 或改用 `npm audit --registry=https://registry.npmjs.org` 单独跑。

运行时探针在 `tools/probe/`（`npm run test:runtime` 会自动准备 5173 与 9222；`npm run test:visual` 会自动准备 5173、9222 与隔离曲库；单独跑探针时才需手工保持两个进程）：

| 脚本                       | 用途                                    |
| -------------------------- | --------------------------------------- |
| `audit.mjs`                | 侧栏 11 页巡检，收集 console 错误/警告  |
| `stage-cycle.mjs [n]`      | 播放页开合，校验条几何复位              |
| `smoke-ps.mjs`             | 播放设置弹层开 / Esc / 点遮罩           |
| `func-sweep.mjs`           | 搜索、队列、歌词弹层、主题、播放控制    |
| `responsive-check.mjs`     | 窄窗（900×600 / 860×560）横向溢出       |
| `desktop-lyrics-check.mjs` | 桌面歌词浮窗内容与开关窗                |
| `ipc-audit.mjs`            | main 注册 / preload 暴露的 IPC 双向差集 |
| `css-dead-classes.mjs`     | CSS 类名是否有 DOM/JS 引用              |

跑运行时探针前先 `Page.reload`：Vite HMR 的中间态会产生 `Failed to reload /src/App.jsx` 之类假错误。

## IPC 约定

- **入参**：`ipcRenderer.invoke/send/sendSync` 带参数时一律传单个命名对象，不传位置参数。
- **失败**：`electron/lib/ipc-result.cjs` 只在 `ipcMain.handle` 注册层兜底，未捕获异常转成 `{ ok: false, msg }`；`ipcMain.on`/`sendSync` 路径没有这层统一包装，仍需 handler 自己处理。业务失败也应由 handler 自身返回同形状。
- **退出兜底**：`playlists-save-now` 走 `sendSync`；主进程同步校验歌单、递增长度/版本并把数据接管到内存后立即返回，磁盘写入异步完成，渲染层 `beforeunload` 不依赖会随窗口销毁而取消的异步 IPC。拖入本地音频时 preload 只把真实 `File` 经 `webUtils.getPathForFile` 换算成路径后调用 `parseAudioFiles`，渲染层不能直接向主进程传任意路径。
- **成功**：写操作和音源查询返回 `{ ok: true, ... }`。下面这些只读通道的返回类型本身就是语义，保留直接值，不包 `{ ok }`：

| 通道                                           | 返回                                       |
| ---------------------------------------------- | ------------------------------------------ |
| `image-data-url`                               | data URL 字符串；无封面/非法 URL 为 `null` |
| `downloads-list`                               | 文件数组                                   |
| `open-audio-files` / `open-audio-folder`       | 曲目数组；取消为 `[]`                      |
| `playback-state-load`                          | 快照对象；无快照/损坏为 `null`             |
| `get-close-action`                             | `'tray'` 或 `'quit'`                       |
| `get-ui-settings`                              | 设置对象                                   |
| `window-is-maximized`                          | boolean                                    |
| `desktop-lyrics-open` / `desktop-lyrics-close` | boolean                                    |

新增通道优先走 `{ ok, ... }`；确实要返回裸值时必须在上表登记，并在渲染层按类型消费。

## 打包（Windows）

```bash
npm run dist:dir     # 只出 release/win-unpacked，便于先验证
npm run dist         # NSIS 安装包 + 便携版 exe
```

两个 LX 内核随包分发前必须确认再分发授权，打包时显式设置：

```powershell
$env:LX_CCNET_LICENSE_ACK='1'
$env:LX_XINGHAI_LICENSE_ACK='1'
npm run dist
```

星海脚本位于 `electron/lx/xinghai-music-sourcev3.2.23.js`，首次启动复制到 userData；不设置对应 ACK 时许可闸门会拒绝打包。

- **引擎脚本由打包前拉取补齐**：`electron/lx/CCNET.js` 与星海脚本被 `.gitignore` 排除；`npm run dist` / `dist:dir` 会先执行 `node scripts/fetch-lx-engines.cjs`，缺少内置副本时按 `engines.cjs` 的固定地址下载并校验锁定 SHA-256，再把结果交给 `scripts/lx-license-check.cjs`。仓库外备份仍需包含两个脚本与 `SHA256SUMS.txt`（加密压缩包/私有对象存储/离线介质保存，恢复步骤见备份目录的 `README.txt`），作为 CDN 不可达时的离线来源；备份目录的具体位置不写入公开仓库。
- GitHub Release 工作流在确认项目再分发授权的前提下注入了 `LX_CCNET_LICENSE_ACK=1` / `LX_XINGHAI_LICENSE_ACK=1` 并执行同样的质量门与 `npm run dist -- --publish never`；本地打包仍需自己设置 ACK。

- 产物在 `release/`（已 gitignore）。
- `build.electronDist` 指向 `node_modules/electron/dist`，打包不再从 GitHub 下 Electron；
  内网/离线环境只需预先装好 `electron`。
- 首次打 NSIS 需要 electron-builder 的 `nsis / 7zip / winCodeSign` 工具包。GitHub 不可达时设镜像：

```bash
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run dist
```

- 未配置代码签名证书时会跳过签名（Windows SmartScreen 会提示未知发布者）；正式分发前应配置证书。
- 自动更新使用 HTTPS generic feed；`XINGXING_UPDATE_URL` 只接受公网 HTTPS、443 端口、无账号密码的地址。设置 `XINGXING_UPDATE_PUBLISHER` 后，electron-updater 会用该发布者名校验 Windows 安装包签名；未设置时不做应用内签名校验，设置页“数据与关于”会显示更新源主机，并提示安装前确认来源可信。
- NSIS 卸载**不会删除** `%APPDATA%\xingxing-music`（`deleteAppDataOnUninstall: false`）。该目录存着歌单、本地曲库索引、登录态、播放现场；目录名固定为 `xingxing-music`，不随显示名「星星Music」变化（`electron/main.cjs` 用 `app.setPath('userData', …)` 显式锚定）。需要彻底清理时由用户手动删除该目录。

## 已知安全权衡

- 渲染层 `dist` 留在 `app.asar` 内，不再进入 `asarUnpack`；`app://` 通过 Electron 的 asar-aware `fs` 流式读取，因此 `enableEmbeddedAsarIntegrityValidation` 的完整性校验覆盖渲染层。未配置代码签名时，攻击者仍可直接替换未签名的可执行文件。
- `enableNodeOptionsEnvironmentVariable` 保留为 `true`：Electron 会过滤 `execArgv` 里的 `--permission`，第三方引擎子进程只能通过 `NODE_OPTIONS` 获得 Node 权限模型。这是有意为之，不是配置错误。子进程的 `NODE_OPTIONS` 由 `engine-runtime.cjs` 的 `buildEngineNodeOptions()` 重新构造，子进程环境变量由 `buildEngineEnv()` 按 OS 基础变量白名单（`PATH`/`SystemRoot`/`TEMP`/`HOME`/`LANG` 等）过滤后只额外注入 `NODE_OPTIONS`，**不继承外部 token、代理凭据或其他环境变量**，避免 `--require`/`--import` 注入与敏感信息泄露；对应测试为 `test/lx-engine-runtime.test.mjs`。
- 第三方音源脚本（CCNET、星海、自定义源）逐个运行在独立 `utilityProcess` 中并受 Node Permission Model 限制（只读应用安装目录、不能写文件/起子进程）。进程内的 `electron/lx/engine-sandbox.cjs` 使用 `vm` 独立 realm，所有门面对象（Buffer、URL、console、定时器、lx）都在沙箱内构造，不向上下文注入宿主对象或宿主 Function；宿主与脚本只通过白名单字符串信封（请求/定时器/URL/随机数/摘要）通信，即便脚本拿到 `constructor` 也只会得到沙箱内被禁用的 `Function`。**Node `vm` 本身不是安全边界**，真正的隔离边界是 `utilityProcess` + Permission Model + 哈希校验；脚本仍可访问公网，只应加载内置/可信来源。
- 拖入本地音频导入：渲染层不能再把任意路径传给主进程；`preload.cjs` 只接收拖入事件里的真实 `File`，在 preload 内用 Electron `webUtils.getPathForFile` 换算路径后走 `parse-audio-paths`，主进程继续校验主窗口 sender、绝对路径、音频扩展名与 `stat` 普通文件后才入库。即使渲染层被注入脚本，也无法凭空构造可导入的路径或导入非音频文件。

## 已知架构债务

- `src/App.jsx` 已从 962 行收敛到约 336 行，A-2 收口：播放会话与派生由 `src/hooks/usePlayerDomain.js` 装配、15 份 Context 值由 `src/hooks/useAppContextValues.js` 打包、外壳四块 props 由 `src/ui/appShellModel.js` 组装，App 只剩领域接线与 `<AppShell />`（下载/音质/本地曲库动作/搜索/发现/无限流/歌词/右键菜单八个领域已整块下沉到 `src/hooks/useAppMusicDomains.js`，App 侧只保留一次装配调用与解构）；`src/hooks/usePlaybackKernel.js` 已收敛到 255 行、只做命令装配，起播状态机工厂与缓冲令牌/连续自动跳过计数已拆到 `src/hooks/usePlaybackEngine.js`（170 行），A-3 的结构拆分完成；`src/lib/playbackPlay.js` 仍是 302 行的起播状态机，事务化进一步下沉留作后续；Provider 嵌套、AppFrame、播放区与全局浮层已收口到 `src/ui/AppShell.jsx`，搜索、歌词偏好与发现页数据已收口到 `src/hooks/useSearchDomain.js`、`src/hooks/useLyricsPreferences.js`、`src/hooks/useDiscoverDomain.js`（ExploreContext 值由后者一并构造），播放条界面状态与队列批量选择已收口到 `src/hooks/usePlaybackUiState.js`，续播/内核/音频事件/EQ/系统媒体已收口到 `src/hooks/usePlaybackSession.js`，资料库集合与歌单弹层已收口到 `src/hooks/useLibraryDomain.js`，下载列表/任务机/入队函数与 DownloadContext 已收口到 `src/hooks/useDownloadsDomain.js`，播放历史与 HistoryContext 已收口到 `src/hooks/usePlaybackHistory.js`，列表点播、右键菜单与下一首播放已收口到 `src/hooks/useTrackContextMenu.js`，全局提示/错误上报、音质切换回滚与窗口最大化已分别收口到 `src/hooks/useAppNotifications.js`、`src/hooks/useAudioQualitySwitch.js`、`src/hooks/useWindowMaximized.js`，外壳已拆到 `src/ui/AppFrame.jsx`、`src/hooks/useAppChrome.js`，页面路由与错误边界已收口到 `src/ui/AppContent.jsx`，侧栏分组装配已收口到 `src/ui/AppSidebar.jsx`，常驻播放层已收口到 `src/ui/PlaybackArea.jsx`，应用级浮层与音频出口已收口到 `src/ui/AppOverlays.jsx`，十五份 Context 值已分别收口到 `src/hooks/usePlayerStateContextValue.js`（播放核心 4 键）、`usePlayerActionsContextValue.js`、`useQueueContextValue.js`、`useQueueSelectionContextValue.js`、`useLibraryContextValue.js`、`useDownloadContextValue.js`、`useHistoryContextValue.js`、`useSearchContextValue.js`、`useExploreContextValue.js`、`useNavigationContextValue.js`、`useSettingsContextValue.js`、`useAppearanceContextValue.js`、`useAccountContextValue.js`、`useAppActionsValue.js`，`LyricsContext`（`lyrics/lyricOffset/lyricOverride/lyricRef/currentLyricIndex`）与 `LikedContext`（`likedKeys/toggleTrack`）分别由 `useAppContextValues` 与 `useLibraryDomain` 提供，`PlayerBar` 改为 `track/transport/playbackMode/volumeControl/lyrics/settings/barRef` 七组 props，队列删除/清空/排序/拖拽/入队已收口到 `src/hooks/useQueueMutations.js`，点歌/重试/切音质/播放全部/来源列表起播已收口到 `src/hooks/usePlaybackRequests.js`，下一首/上一首的下标与随机袋规则已收口到 `src/hooks/useTrackNavigation.js`，播放/暂停切换与续播失败重取已收口到 `src/hooks/usePlaybackToggle.js`；队列与洗牌袋的纯逻辑已抽到 `src/lib/queueOps.js`、`src/lib/shuffleBag.js`，取流重试状态机已抽到 `src/lib/streamResolver.js`，媒体就绪/试听段/断点定位已抽到 `src/lib/audioLoad.js`，淡入与取消已收口到 `src/lib/audioFade.js`，播放前 EQ/CORS 准备已收口到 `src/lib/audioOutput.js`，起播失败后的撤源与沿队列跳曲已收口到 `src/lib/playbackFailure.js`，均有单测；当前通过 `AppContexts`、`ErrorBoundary`、`PlaybackArea` 等边界降低影响面。
- 搜索取消（D-3）：渲染层每轮搜索带 `sessionId`，改词/清空/看门狗超时会通过 `search-cancel` 取消整轮 IPC；QQ、网易云、落雪把 `AbortSignal` 传到 HTTP 请求并断开 socket，汽水通过注入自定义 `fetch` 合并取消信号，四源搜索都会在实际网络层中止。聚合探索（`all=true`）不参与单轮搜索取消。
- `tsconfig.checkjs.json` 对 `electron/net`、`electron/lib` 与 `src/lib` 纯模块开启 `checkJs`、`strict`，当前 0 错误；`tsconfig.checkjs-store.json` 另外让 `persistence`、`settings`、`audio-cache`、`trusted-paths`、`lyrics-window`、`main-window`、`tray` 七个文件保持 0 诊断；`tsconfig.checkjs-ui.json` 覆盖 `src/components/**/*.jsx`、`src/hooks/**/*.js`、`src/pages/**/*.jsx` 与 `src/App.jsx`（含其导入的 `src/ui` 依赖），同样开启 strict，当前 0 错误。`tsconfig.checkjs-electron.json` 把 `electron/**/*.cjs` 全部纳入 strict，当前 0 诊断；`typecheck-electron-strict-baseline.json` 记录 0 条存量，任何新增诊断都会让 `npm run typecheck` 失败，见 `TYPECHECK.md`。

## 目录

```
electron/          主进程：窗口、IPC、协议、第三方音源/登录
  main.cjs         入口、协议注册、IPC、CSP/权限策略
  lxsource.cjs     落雪音源 IPC 编排（搜索 / 取流 / 歌词 / 榜单 / 引擎更新 / 自定义音源）
  lx/              落雪实现：HTTP/SSRF、音源偏好、引擎进程、自定义音源、搜索、取流兜底、歌词、榜单；CCNET.js 为内置脚本
  qqmusic.cjs / netease-source.cjs / qishui-source.cjs
  preload.cjs      渲染层 API 白名单（contextBridge）
src/
  App.jsx          应用编排（域装配 + AppShell 外壳）
  components/      PlayerBar、ModalMask、TrackRow 等通用件
  pages/           11 个侧栏页面 + 播放页
  hooks/           播放/搜索/歌词/焦点陷阱/外壳交互等
  ui/              AppFrame、PlaybackArea、玻璃、滑杆、导航液态件
  types/           跨进程 preload 契约、模型、设置与 Context 类型
  design/          设计 token、内容层/功能层样式
tools/probe/       运行时 CDP 探针
scripts/           构建辅助（等待端口、CSS 检查）
```
