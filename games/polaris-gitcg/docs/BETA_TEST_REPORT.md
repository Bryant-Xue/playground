# Polaris 七圣召唤 Phase 5 Beta 内测验收报告

- **目标模块**: `games/polaris-gitcg/`（分支 `feat/gitcg`，独立 AGPL-3.0-or-later 服务进程）
- **锁定版本**: Genshin Impact Genius Invokation TCG **`v7.1.0`**（`@gi-tcg/core@0.21.0` & `@gi-tcg/data@0.21.0`）
- **发布状态**: **Beta Release Candidate（满足真实朋友多人联机内测要求）**

---

## 1. 验收清单与实测结论

| 验收维度 | 核心验证项 | 实测结果 | 证据文件 |
| --- | --- | --- | --- |
| **卡牌与规则审计** | 155/147 角色、597/482 行动牌、566 衍生实体、629 分享码、1,050 局自博弈、原始引擎差分比对 | **全部通过**（`0` 错误 / `0` 超时 / 147 角色 100% 实机出场） | [CARD_AUDIT_REPORT.md](./CARD_AUDIT_REPORT.md)、[SELF_PLAY_REPORT.md](./SELF_PLAY_REPORT.md) |
| **美术资源体系与合规** | Piovium API/仓库版权调查、`assets:template/import/sync/verify`、缩略图+高清拆分、14 类覆盖统计 | **全部通过**（零 HoYoverse 图片入库、完全离线 SVG+Web Audio） | [ASSETS_LICENSE.md](./ASSETS_LICENSE.md)、[asset-pack.mjs](../scripts/asset-pack.mjs) |
| **UI / 动效 / 音效 / 移动端** | 11 种反应 SVG/CSS 特效、攻击弧线、护盾徽章、扇形手牌、0–100% 音量条、减弱动画、构筑器费用曲线与共鸣徽章 | **全部通过**（390px 移动端横溢出 = `0`） | [06_battle_table.png](./screenshots/06_battle_table.png)、[07_elemental_reaction.png](./screenshots/07_elemental_reaction.png)、[09_mobile_battle.png](./screenshots/09_mobile_battle.png) |
| **全套单元测试与集成测试** | `npm test`（14 文件 / 46 用例，含隐藏信息、`preview`、`selectCard`、RNG、GC、`/api/legal`、重启错误码） | **14 文件 / 46 用例全部 PASS** | `games/polaris-gitcg/packages/server/test/*.test.ts` |
| **多浏览器 E2E 与实录** | `npm run test:e2e`：Chromium Desktop/Wide/Mobile + WebKit Desktop、完整自然全击倒胜利（无认输） | **6 执行用例全部 PASS（3 skipped 仅避免多端重复跑击杀录像）**；外部请求数 = `0`；1.8MB 录像 | [beta-match.webm](./recordings/beta-match.webm)、[10_natural_lethal_ko.png](./screenshots/10_natural_lethal_ko.png) |
| **Caddy 代理与 Beta 隔离包** | 真实 Caddy v2.11.9 代理 `/gitcg-beta/*` -> `PORT=3015` + WebSocket + 重启恢复 + 部署回滚脚本 | **全部验证 PASS** | [BETA_DEPLOY.md](../deploy/beta/BETA_DEPLOY.md) |
| **并发与性能基准** | 20 并发房间（40 玩家）并发推局、延迟与内存检测 | `/healthz` P95 `1.47ms`、峰值 Heap `280.23MB` | [PERF_AND_HOSTING_REPORT.md](./PERF_AND_HOSTING_REPORT.md) |
| **现有平台零回归** | `lobby/server.mjs`、已有游戏零修改；`polaris-tables` 构建+单测+集成测试复测 | **全部 PASS**（未破坏任何现有功能） | `games/polaris-tables/` |

---

## 2. 仍保留至后续版本（Phase 8 规划）的非阻塞范围

按开发路线与范围约定，以下功能不纳入本 Beta：
- 官方内置 PvE 陪练 AI 界面与房间人机按钮；
- 观战席位（Spectator mode）与战局历史数据库持久化回放中心；
- 2v2 / 多人混战 / 自定义卡牌编辑器；
- 天梯排位或跨服匹配队列。
