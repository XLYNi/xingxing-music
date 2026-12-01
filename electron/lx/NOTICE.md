# LX 内核文件说明（electron/lx/）

`CCNET.js`（3.7.0，约 2.1 MB，混淆后的第三方落雪音源内核）与
`xinghai-music-sourcev3.2.22.js`（3.2.22，约 25 KB，星海备用源）用于在线音源解析，运行时由
`electron/lxsource.cjs` 在隔离的 utilityProcess 中加载。

## 为什么不在仓库里

- 两个文件都没有随附许可证文本，来源与再分发条款未核实；在确认授权前不纳入版本库，
  避免把不明授权的二进制/脚本随源码分发。
- `.gitignore` 因此忽略 `electron/lx/CCNET.js` 与 `electron/lx/xinghai-music-sourcev3.2.22.js`。

## 本地复现要求

从你获得该内核的原始渠道放入 `electron/lx/CCNET.js`，并校验 SHA-256：

```
node scripts/verify-lx.cjs
```

首次启动会把这份内置副本复制到 userData 的 `lx/CCNET.js`（开发态为 `dev-data/lx/CCNET.js`）。
之后主源只读 userData 副本；`electron/lx/CCNET.js` 保留为首次安装/恢复来源。
更新后的版本/哈希记录在 `userData/lx/engine-state.json`，不会覆盖内置副本。

期望值（内置副本首次复制时）：

```
107C2AE0F95461AB360B7343F5507D886247734F86302F0AB422FE478E017C26
```

哈希不符时不要运行：混淆脚本会拿到网络与文件访问能力，必须确认文件未被替换。

## 打包边界

`npm run dist` / `npm run dist:dir` 在检测到内置 LX 内核时默认拒绝打包；确认已获得再分发授权后，
显式设置 `LX_CCNET_LICENSE_ACK=1` 和 `LX_XINGHAI_LICENSE_ACK=1` 再执行。`NOTICE.md` 会随
`electron/**/*` 打进安装包。许可闸门检查的是 `electron/lx/` 下的内置副本，不是用户可写的运行副本。

## 运行边界

- 只在 `utilityProcess` 中执行，崩溃不影响主进程。
- 通过 `LX_BOARD_HARD_CAP` / 搜索分页上限限制单次结果规模。
- 若两个副本都缺失，落雪相关功能应报"内核缺失"，不要回退到在主进程 `vm` 里执行。

## 第二引擎：星海 3.2.22（默认备用）

`electron/lx/engines.cjs` 把星海作为默认启用的第二引擎：CCNET 始终先取流，只有主源失败才调用。
运行时不会直接执行远程脚本；脚本默认随包放在 `electron/lx/xinghai-music-sourcev3.2.22.js`，
首次启动复制到 userData 的 `lx/xinghai-music-sourcev3.2.22.js`（开发态为 `dev-data/lx/`）。
若安装包未带该文件，才从锁定直链下载并校验 SHA-256，之后只读本地副本。
`XINGXING_LX_SECONDARY=0` 可强制关闭；`XINGXING_LX_SECONDARY_SCRIPT` 仍可覆盖脚本路径。

星海脚本不纳入版本库；确认 `LX_XINGHAI_LICENSE_ACK=1` 后才允许随安装包分发。
许可确认是打包闸门，不是运行时加载条件；未确认授权前不要随包分发。

### 引擎更新检查

设置页「引擎 → 音源引擎更新」只做手动检查：CCNET 读取 GitHub `chao921125/document`
的最新提交，再经 jsDelivr 按该 commit 读取 `CCNET.js`；星海解析
`https://zrcdy.dpdns.org/lx/vers.php` 的「标准版」段落。检查只显示版本、哈希和原始下载链接，
不写磁盘、不下载、不替换、不执行新脚本。

客户端不提供自动安装入口，也不在后台静默替换。用户复制链接后自行处理下载文件；
若要让客户端采用新脚本，需由用户把下载脚本放到引擎路径，再走签名覆盖流程：用
`scripts/lx-sign-engine.cjs <engineId> <version> <sha256> <privateKeyPath>` 生成签名，
把版本、哈希和签名写入 `engine-state.json`。私钥只放发布机/CI secret，不进仓库与安装包。
`engine-state.json` 中没有有效签名的覆盖项会被忽略并回退内置版本。

## 用户导入的自定义音源

设置页「自定义音源」允许用户导入自己的 LX 兼容 `.js` 脚本。这些脚本不在本项目分发范围内，
来源、授权和安全性由用户自行确认并承担风险。客户端只做以下边界：

- 导入时只做 UTF-8 解码、大小上限和 `vm.Script` 语法编译检查，不执行脚本；默认不启用。
- 脚本复制到 `userData/lx/custom-engines/`，记录 SHA-256；启用加载前按同一份字节校验，落盘后被修改会拒绝加载。
- 只在独立 `utilityProcess` 中运行，受 Node Permission Model 限制，不能读取用户文件；没有发布方签名。
- 空 `allowedHosts` 只做公网 SSRF 防护，不限制公网域名；脚本仍可访问任意公网地址。
