# Bluff Cards 部署记录（playground.polaris-vi.org）

本文件记录本次线上部署的实际配置，便于日后维护与迁移。

## 线上环境

| 项目 | 值 |
| --- | --- |
| 访问地址 | https://playground.polaris-vi.org |
| 服务器 | `<your-server-ip>`（`<your-server-host>`），SSH 用户 `<user>` |
| 系统 | Debian GNU/Linux 13 (trixie)，x86_64 |
| 配置 | 1 核 / 943 MB 内存 / 8 GB 磁盘（已加 2 GB swap） |
| 项目目录 | `/srv/bluff-cards` |
| Node | v22.23.3（NodeSource 源） |
| 应用进程 | systemd 服务 `bluff-cards`，监听 `127.0.0.1:3000` |
| 反向代理 | Caddy v2.11.7，监听 80 / 443，自动申请 Let's Encrypt 证书 |
| 证书目录 | `/var/lib/caddy/.local/share/caddy/certificates/` |
| Caddy 配置 | `/etc/caddy/Caddyfile` |
| 应用日志 | `sudo journalctl -u bluff-cards -f` |
| Caddy 日志 | `sudo journalctl -u caddy -f`（文件日志在 `/var/log/caddy/`） |

## 架构

```
手机 / 电脑
   │  HTTPS (443) + WSS
   ▼
Caddy  ── 自动 HTTPS、HTTP→HTTPS 跳转、WebSocket 升级
   │  HTTP (127.0.0.1:3000)
   ▼
Node (Express + Socket.IO)  ── 同时提供 API、WebSocket 与前端静态文件
```

## 常用命令

```bash
# 状态
sudo systemctl status bluff-cards caddy
curl -s https://playground.polaris-vi.org/healthz

# 日志
sudo journalctl -u bluff-cards -f
sudo journalctl -u caddy -f

# 重启
sudo systemctl restart bluff-cards
sudo systemctl reload caddy

# 更新发布（在服务器上）
cd ~/bluff-cards
git pull                       # 或用 tar 重新传输代码
npm ci
npm run build
sudo systemctl restart bluff-cards

# 完整重新部署（幂等）
bash scripts/server-deploy.sh playground.polaris-vi.org
```

## 重要提醒

1. **房间状态保存在内存中**：重启 `bluff-cards` 会丢失所有进行中的房间。
   请尽量在没有对局时更新。
2. **单实例**：不能同时跑两个进程（房间不共享），否则同一房间的玩家可能落到不同进程。
3. **SSH 密钥需要轮换**：部署用的私钥曾通过聊天传输，建议尽快更换：
   ```bash
   ssh-keygen -t ed25519 -C "new-deploy-key" -f ~/.ssh/bluff_new
   ssh-copy-id -i ~/.ssh/bluff_new.pub <user>@<your-server-ip>
   # 验证新密钥可用后，从 ~/.ssh/authorized_keys 中删除旧公钥（注释为 openssh-ed25519-20261013）
   ```
4. **本地代理干扰**：本机若开着代理（fake-IP 模式），域名会解析成 `198.18.x.x`，
   SSH/curl 需要加 `-o ProxyCommand=none` 或 `--resolve 域名:443:<your-server-ip>`。

## 2026-11-08 发布：牌桌版

- 线上目录 `/srv/bluff-cards` 已替换为牌桌版；**旧版本保留在 `/srv/bluff-cards-prev-20261108`**。
- 回滚（约 5 秒）：
  ```bash
  mv ~/bluff-cards ~/bluff-cards-table && mv ~/bluff-cards-prev-20261108 ~/bluff-cards && sudo systemctl restart bluff-cards
  ```
- 新增可选环境变量（不配置即用默认值）：`MAX_ROOMS`、`MAX_ROOMS_PER_IP`、`ROOM_INACTIVE_TTL_MS`、`SOCIAL_COOLDOWN_MS`，说明见 `.env.example`。
- 用源码压缩包发布时，先删掉 `packages/*/tsconfig.tsbuildinfo`，否则 `tsc -b` 会误以为已经构建过而跳过服务端编译。
- 前端带 Service Worker：发布后玩家页面会在新 SW 接管时自动刷新一次（会话自动恢复，不影响对局）。
- 本地联调机器人：`node scripts/bots.mjs <房间码> [人数] [服务器地址]`。

## 2026-11-09 起：部署在游戏大厅的 /bluff/ 子路径下

- 站点根路径 `/` 现在是游戏大厅（/srv/playground-lobby，见其 README.md），吹牛扑克在 `https://playground.polaris-vi.org/bluff/`。
- 前端默认以 `/bluff/` 为 base 构建（`packages/client/vite.config.ts`，可用 `BASE_PATH=/` 改回根路径）；Socket.IO 路径为 `/bluff/socket.io`。
  站内绝对路径一律用 `packages/client/src/lib/base.ts` 的 `withBase()` 拼接。
- **服务端不需要知道前缀**：Caddy 用 `handle_path /bluff/*` 去掉前缀后转发到 127.0.0.1:3000。
- 旧邀请链接 `/room/XXXXXX` 由 Caddy 302 到 `/bluff/room/XXXXXX`；根路径的 `/socket.io` `/api` `/healthz` `/music` 仍转给本服务（兼容旧缓存前端）。
- Caddyfile 由 `/srv/playground-lobby/deploy/Caddyfile` 管理；`scripts/server-deploy.sh` 检测到大厅配置时不会覆盖它。
- 只改前端时：`npm run build -w @bluff-cards/client` 即可，无需重启 bluff-cards（不会打断对局）。
