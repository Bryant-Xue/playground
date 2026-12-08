# 第三方依赖、许可证与源码获取说明

本模块 `games/polaris-gitcg/` 作为独立进程服务运行于 `127.0.0.1:3005`（对外入口 `/gitcg/`），通过标准 HTTP / WebSocket 协议与 Polaris 游乐场主大厅隔离通信。

## 核心规则引擎与数据依赖（AGPL-3.0）

| 包名 | 锁定版本 | 许可证 | 上游来源 |
|---|---|---|---|
| `@gi-tcg/core` | `0.21.0` | AGPL-3.0-or-later | [piovium/genius-invokation](https://github.com/piovium/genius-invokation) (`42e4e46a39b9c27ae6d326b62bbda9cea70c050b`) |
| `@gi-tcg/data` | `0.21.0` (`v7.1.0`) | AGPL-3.0-or-later | [piovium/genius-invokation](https://github.com/piovium/genius-invokation) (`packages/data`) |
| `@gi-tcg/assets-manager` | `0.21.0` | AGPL-3.0-or-later | [piovium/genius-invokation](https://github.com/piovium/genius-invokation) (`packages/assets-manager`) |
| `@gi-tcg/typings` | `0.21.0` | AGPL-3.0-or-later | [piovium/genius-invokation](https://github.com/piovium/genius-invokation) (`packages/typings`) |

- 本模块 `games/polaris-gitcg/` 整体采用 **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)**，完整许可证文本见同级 [LICENSE](./LICENSE)。
- 主仓库的其余已有子项目（`lobby/`、`games/bluff-cards/`、`games/polaris-tables/`、`games/polaris-splendor/`）不导入任何 AGPL 代码，保持其原有 **MIT** 许可证及架构不变。
- 网络对应源代码（Corresponding Source）获取入口：随本仓库 `games/polaris-gitcg/` 完整提供，前端页面页脚亦提供源码仓库跳转链接。

## 基础设施与工具依赖（MIT / Apache-2.0 / ISC）

- `express` (`^4.21.2`, MIT)
- `socket.io` / `socket.io-client` (`^4.8.1`, MIT)
- `react` / `react-dom` (`^18.3.1`, MIT)
- `vite` (`^5.4.11`, MIT), `tailwindcss` (`^3.4.17`, MIT)
- `esbuild` (`^0.24.2`, MIT), `typescript` (`^5.7.2`, Apache-2.0), `vitest` (`^2.1.8`, MIT)

## 静态数据交叉校验参考

- [theBowja/genshin-db](https://github.com/theBowja/genshin-db) (MIT)
- [oxygen-dioxide/genius-invokation-database](https://github.com/oxygen-dioxide/genius-invokation-database) (MIT)
- [七圣召唤规则集](https://yihuai-gao.github.io/genius-invokation-rule-set/) & [BWIKI 七圣召唤](https://wiki.biligame.com/ys/%E4%B8%83%E5%9C%A3%E5%8F%AC%E5%94%A4)
