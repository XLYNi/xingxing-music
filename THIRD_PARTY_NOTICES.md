# 第三方声明

本仓库自有代码采用 MIT 许可。以下第三方组件、服务与脚本仍归各自权利人所有，适用其各自条款。

## 运行时依赖

下表来自 `package.json` 的直接依赖及其包内 `license` 字段；完整依赖树与许可证文本见 `package-lock.json` 和 `node_modules/<包名>/LICENSE`。

| 包                        | 版本    | 许可证             |
| ------------------------- | ------- | ------------------ |
| `@tanstack/react-virtual` | 3.14.28 | MIT                |
| `electron-updater`        | 6.8.11  | MIT                |
| `iconv-lite`              | 0.7.3   | MIT                |
| `jschardet`               | 4.1.0   | 0BSD               |
| `music-metadata`          | 13.0.1  | MIT                |
| `pinyin-pro`              | 3.29.5  | MIT                |
| `qishui-music-api`        | 0.2.1   | MIT                |
| `qqmusic-api-enhanced`    | 1.0.11  | MIT AND Apache-2.0 |
| `qrcode`                  | 1.5.4   | MIT                |

React、Electron、Vite、Vitest、ESLint、Prettier、TypeScript、electron-builder 等开发/构建依赖同样适用各自许可证，不因本仓库的 MIT 许可而改变。

## 不随仓库分发的音源脚本

`electron/lx/CCNET.js` 与 `electron/lx/xinghai-music-sourcev3.2.22.js` 被 `.gitignore` 排除：

- 两份文件没有随附可核实的许可证文本，来源与再分发条款未确认。
- 它们不属于本仓库的 MIT 许可范围；克隆仓库不会获得这两份脚本，也不会获得任何再分发授权。
- 打包闸门默认拒绝把这两份脚本放入安装包；只有显式确认授权并设置对应 `ACK` 环境变量才允许打包。

## 第三方音乐服务

QQ 音乐、网易云音乐、汽水音乐、落雪/CCNET、星海等名称、接口、账号体系与音乐内容归各自权利人所有。本项目：

- 与上述服务无隶属、合作或官方背书关系；
- 不授予任何音乐内容、账号、接口或商标的使用、复制、再分发许可；
- 使用者需自行遵守各服务条款、版权规则与当地法律。

## 安全与漏洞

安全问题请按 [`SECURITY.md`](SECURITY.md) 私下报告，不要在公开 issue 中贴账号、Cookie、密钥或可利用细节。
