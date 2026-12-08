# 七圣召唤 v7.1.0 Beta 内测部署与回滚说明

本目录提供与现有 Polaris 正式版（端口 `3005`、路由 `/gitcg/*`）完全隔离的 Beta 内测部署方案：

- **独立端口**: `127.0.0.1:3015`
- **独立路径**: `/gitcg-beta/`（通过 `VITE_BASE=/gitcg-beta/` 构建客户端，并由 Caddy `handle_path /gitcg-beta/*` 去除前缀转发，完整支持 HTTP 与 Socket.IO WebSocket 升级）
- **零侵入**: 不修改 `lobby/server.mjs`、`lobby/games.json`、其他任何游戏或正式 Caddy 站点配置。

## 1. 一键本地 / 服务器内测启动

```bash
chmod +x deploy/beta/deploy-beta.sh deploy/beta/rollback-beta.sh
./deploy/beta/deploy-beta.sh
```

随后挂载 `deploy/beta/Caddyfile.beta`（或将 `Caddyfile.beta.snippet` 追加到主机 `Caddyfile` 并 `caddy reload`）：

```bash
caddy run --config deploy/beta/Caddyfile.beta
```

访问地址：`http://<域名或主机>:8080/gitcg-beta/`。

## 2. 可选：挂载本地授权卡面资源包

在服务端所在目录放置由 `npm run assets:import` 生成的 `assets-pack/`（含 `manifest.json`）：
服务端启动时将自动挂载静态目录 `/assets-pack` 并向前端下发 `/api/assets/manifest`。

## 3. 安全停机与回滚

```bash
./deploy/beta/rollback-beta.sh
```

若服务端进程重启：进行中房间状态仅驻留内存，已连接客户端会自动重连并在收到 `ROOM_NOT_FOUND` 后获得中文重启失效提示，可立即一键重建房间。
