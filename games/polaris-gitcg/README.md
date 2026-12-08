# Polaris 七圣召唤（Genius Invokation TCG）

基于 [Piovium `@gi-tcg/core@0.21.0` & `@gi-tcg/data@0.21.0`](https://github.com/piovium/genius-invokation) 构建的 Polaris Playground 独立多人联机七圣召唤游戏服务，目标游戏版本锁定为 **v7.1.0**。

## 许可证说明（AGPL-3.0）

- 本模块（`games/polaris-gitcg/`）基于上游 AGPL-3.0 开源引擎 `@gi-tcg/core` 与 `@gi-tcg/data` 开发，因此整个 `games/polaris-gitcg/` 独立服务模块采用 **AGPL-3.0-or-later** 许可证发布（见 [LICENSE](./LICENSE) 与 [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)）。
- 主游戏大厅（`lobby/`）与平台内其余 MIT 游戏模块仅通过 HTTP 健康检查、房间查询接口及 URL 跳转与本服务松耦合集成，不直接导入本服务内部代码，从而保持现有平台架构与许可证边界清晰。
- 运行本服务或修改本服务源码并通过网络提供游玩的部署方，应依据 AGPL-3.0 条款向对局玩家提供对应完整源代码（包括本目录源码、锁定的 `package-lock.json` 与 `esbuild` 降级构建脚本）。

## 目录结构

```text
games/polaris-gitcg/
├── packages/
│   ├── shared/   # 联机协议、白名单状态视图、预设牌组与统一素材映射表
│   ├── server/   # 独立 Node 22 HTTP + Socket.IO 服务端（esbuild 降级 vendor/bundle）
│   └── client/   # React + Tailwind 桌面牌桌客户端（挂载路径 /gitcg/）
├── scripts/      # build-vendor.mjs / build-server.mjs / audit-cards.mjs
├── deploy/       # systemd 与 Caddy 部署片段
└── docs/         # DEV_LOG.md 阶段研发记录
```

## 构建与启动（Node 22+）

上游 `@gi-tcg/core@0.21.0` 使用了 Explicit Resource Management (`using`) 语法，构建脚本通过 `esbuild --target=node22` 自动将其降级为可在 Node 22 原生运行的 bundle：

```bash
cd games/polaris-gitcg
npm install
npm run build         # 依次生成 vendor bundle、shared、client 静态产物与 server dist/index.js
npm run typecheck     # 全工作区 TypeScript 校验
npm run audit:cards   # 校验 v7.1.0 静态数据库与预设牌组
npm test              # 运行 Vitest 全量单测与联机集成测试
```

启动生产服务（默认监听 `127.0.0.1:3005`，前缀 `/gitcg`）：

```bash
PORT=3005 PATH_PREFIX=/gitcg node packages/server/dist/index.js
```

健康检查与房间查询接口：

- `GET /healthz`（或 `GET /gitcg/healthz`）：返回 `{ ok, game: "gitcg", version: "v7.1.0", rooms }`
- `GET /api/room/:code`（或 `GET /gitcg/api/room/:code`）：返回房间存在性与加入人数
