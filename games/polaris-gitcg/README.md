# Polaris 七圣召唤（Genius Invokation TCG）

基于 [Piovium `@gi-tcg/core@0.21.0` & `@gi-tcg/data@0.21.0`](https://github.com/piovium/genius-invokation) 构建的 Polaris Playground 独立多人联机七圣召唤游戏服务，目标游戏版本锁定为 **v7.1.0**（当前已达到 **Alpha 可玩版本**）。

## 许可证说明（AGPL-3.0）

- 本模块（`games/polaris-gitcg/`）基于上游 AGPL-3.0 开源引擎 `@gi-tcg/core` 与 `@gi-tcg/data` 开发，因此整个 `games/polaris-gitcg/` 独立服务模块采用 **AGPL-3.0-or-later** 许可证发布（见 [LICENSE](./LICENSE) 与 [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)）。
- 美术与音频素材：内置桌面、卡背、元素、元素骰、武器、通用图标均采用本仓库原创矢量 SVG 与离线 Web Audio 合成音效，**不包含也不再分发米哈游版权图像**，且零外部 CDN 请求。支持玩家与管理员通过本地目录或 `GITCG_ASSET_PACK_DIR` 批量导入自行授权的图片素材包（详见 [ASSETS_LICENSE.md](./docs/ASSETS_LICENSE.md)）。
- 主游戏大厅（`lobby/`）与平台内其余 MIT 游戏模块仅通过 HTTP 健康检查、房间查询接口及 URL 跳转与本服务松耦合集成，不直接导入本服务内部代码，从而保持现有平台架构与许可证边界清晰。

## 目录结构

```text
games/polaris-gitcg/
├── packages/
│   ├── shared/   # 联机协议、图鉴/构筑契约、白名单状态视图、预设牌组与统一素材映射表
│   ├── server/   # 独立 Node 22 HTTP + Socket.IO 服务端（esbuild 降级、官方分享码编解码、安全 RNG）
│   └── client/   # React + Tailwind 完整前端（对战大厅 / 全量卡牌图鉴 / 可视化牌组构筑 / 正式牌桌）
├── e2e/          # Playwright 双人真实浏览器端到端测试（经本地反向代理，完全阻断外网）
├── scripts/      # build-vendor.mjs / build-server.mjs / audit-cards.mjs
├── deploy/       # systemd 与 Caddy 部署片段
└── docs/         # DEV_LOG.md / CARD_AUDIT_REPORT.md / ASSETS_LICENSE.md / screenshots/
```

## 构建、运行与测试（Node 22+）

```bash
cd games/polaris-gitcg
npm install
npm run build         # 依次生成 vendor bundle、shared、client 静态产物与 server dist/index.js
npm run typecheck     # 全工作区 TypeScript 校验
npm run audit:cards   # 校验 v7.1.0 全量卡牌目录（155/147 角色、597/482 行动牌、566 衍生实体、629 分享码）
npm test              # 运行 11 套 Vitest 单测与服务端集成测试
npm run test:e2e      # 启动本地服务端+大厅+反向代理，运行双人真实浏览器 Playwright E2E 测试
```

启动生产服务（默认监听 `127.0.0.1:3005`，前缀 `/gitcg`）：

```bash
PORT=3005 PATH_PREFIX=/gitcg node packages/server/dist/index.js
# 可选：挂载管理员本地扩展资源包（需含 manifest.json）
# GITCG_ASSET_PACK_DIR=/path/to/asset-pack PORT=3005 PATH_PREFIX=/gitcg node packages/server/dist/index.js
```

核心 HTTP 接口：

- `GET /healthz`（或 `/gitcg/healthz`）：返回 `{ ok, game: "gitcg", version: "v7.1.0", rooms, activeMatches }`
- `GET /api/room/:code`：返回房间存在性与加入人数
- `GET /api/catalog`：返回标准 147 角色、482 行动牌、衍生实体及 149 条关键词释义
- `POST /api/deck/validate` / `/api/deck/encode` / `/api/deck/decode`：服务端牌组合法性校验与官方 v7.1.0 分享码编解码
- `GET /api/assets/manifest` / `/api/assets/coverage`：本地素材清单与 13 类素材覆盖率统计
