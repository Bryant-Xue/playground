# Polaris 游乐场（Polaris Playground）

线上体验：https://playground.polaris-vi.org/

本仓库包含 Polaris 游乐场的游戏大厅与全部在线桌游子项目（支持好友开房、电脑玩家与 AI 陪玩）。

## 目录结构

| 目录 | 说明 |
|---|---|
| [`lobby/`](./lobby) | 游戏大厅（静态前端 + 零依赖 Node.js 健康检查与房间路由后端） |
| [`games/bluff-cards/`](./games/bluff-cards) | **吹牛扑克（Bluff Cards）** — 心理博弈纸牌游戏（`/bluff/`） |
| [`games/polaris-tables/`](./games/polaris-tables) | 多款轻量桌游合集：**游泳31（Schwimmen）**（`/swim/`）、**贪心猪（Pig Dice）**（`/pig/`）、**夜市抢铃（Night Market Snap）**（`/bell/`）、**UNO 纸牌**（`/uno/`） |
| [`games/polaris-splendor/`](./games/polaris-splendor) | **璀璨宝石（Splendor）** — 文艺复兴宝石策略桌游（`/splendor/`） |
| [`games/polaris-gitcg/`](./games/polaris-gitcg) | **七圣召唤（Genius Invokation TCG）** — 独立 AGPL-3.0 卡牌对战服务，锁定 v7.1.0（`/gitcg/`） |

## 环境变量说明

各游戏子项目的生产配置（如 `DEEPSEEK_API_KEY`、`SESSION_SECRET` 等）均通过本地 `.env` 文件注入，已从本仓库排除。部署时请参考各子目录下的 `.env.example` 或 README 说明自行配置。
