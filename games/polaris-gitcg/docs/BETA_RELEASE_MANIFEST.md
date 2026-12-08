# 七圣召唤 Phase 6 Beta 版本冻结与上线前检查清单

## 1. 版本冻结信息

- **分支**: `feat/gitcg`（严禁提前合并 `main` 或推覆盖线上正式入口）
- **版本标签**: `gitcg-v7.1.0-beta.1`（Release Candidate 1）
- **锁定规则版本**: Genshin Impact Genius Invokation TCG **`v7.1.0`**
- **Node / 构建基线**: Node `>= 22`（本机验证 `v22.23.5`），保持 `scripts/build-vendor.mjs` 与 `scripts/build-server.mjs` 的 esbuild 降级方案
- **核心锁定依赖版本**（实测自 `package-lock.json`）：
  - `@gi-tcg/core`: `0.21.0`（AGPL-3.0-or-later）
  - `@gi-tcg/data`: `0.21.0`（AGPL-3.0-or-later）
  - `@gi-tcg/assets-manager`: `0.21.0`（AGPL-3.0-or-later）
  - `@gi-tcg/typings`: `0.21.0`（AGPL-3.0-or-later）
  - `express`: `4.22.3`
  - `socket.io`: `4.8.4`
  - `esbuild`: `0.24.2`
  - `react`: `18.3.1` / `vite`: `5.4.21` / `typescript`: `5.9.3`
  - `vitest`: `2.1.9` / `@playwright/test`: `1.65.2`

---

## 2. 既有服务器基线调研结果（来自仓库既有部署档案）

根据 `lobby/deploy/Caddyfile`、`lobby/deploy/playground-lobby.service`、`games/polaris-tables/deploy/*.service` 及 `games/bluff-cards/DEPLOYMENT.md` 的文档记录：

| 项目 | 仓库文档记载基线 | 上线前仍需通过 SSH 实测确认项 |
| --- | --- | --- |
| **线上域名与反代** | `playground.polaris-vi.org`，Caddy v2.11.7，`/etc/caddy/Caddyfile` | `/etc/caddy/Caddyfile` 当前实际生效内容及 `caddy version` |
| **系统与运行用户** | Debian GNU/Linux 13 (trixie) `x86_64`；服务运行用户 `polaris-playground` | `uname -a`、`/etc/os-release`、`id polaris-playground` |
| **Node.js** | 文档记载曾用 `v22.23.3`（NodeSource） | `node -v && npm -v`（需 `>= 22`） |
| **CPU / 内存 / 磁盘** | `bluff-cards/DEPLOYMENT.md` 曾记录主机为 **1 核 / 943 MB RAM / 8 GB 磁盘 + 2 GB Swap** | **`free -m`、`df -h /`、`nproc` 实测**（GITCG 空载常驻约 **577 MB RSS**，必须确认物理内存或 Swap 裕量） |
| **既有部署目录** | `/srv/playground-lobby`、`/srv/bluff-cards`、`/srv/polaris-tables` | `ls -la /srv` |
| **已占用端口** | `3000`(`/bluff/`), `3001`(`/swim/`), `3002`(`/pig/`), `3003`(`/bell/`), `36104`(`/splendor/`), `3005`(`/gitcg/` 预留), `3100`(`/lobby-api/`), `18081` | `ss -tulnp` 实测确认 `3015` 空闲未冲突 |
| **SSH 连接信息** | 仓库占位 `<your-server-ip>` / `<user>`（未保存任何密钥与 IP） | **需用户提供目标主机 IP/域名、SSH 端口、用户名、密钥路径或认证方式，以及 `sudo` 权限情况** |

---

## 3. 预计服务端变更清单与隔离边界

### 新增 / 独立管理项（仅用于 Beta）
1. **Beta 目录**: `/srv/polaris-gitcg-beta`（待切目录 `/srv/polaris-gitcg-beta-next`，历史快照 `/srv/polaris-gitcg-beta-prev-<STAMP>`）
2. **systemd 服务**: `/etc/systemd/system/gitcg-beta.service`（运行用户 `polaris-playground`，监听 `127.0.0.1:3015`）
3. **Caddy 子路径片段**: 备份 `/etc/caddy/Caddyfile` 为 `/etc/caddy/Caddyfile.bak-<STAMP>` 后，在主站块追加 `/gitcg-beta/*` 反向代理（推荐启用 `basic_auth` 限制受邀测试账号访问）

### 严格保持不动项
- `/srv/playground-lobby`（含 `lobby/server.mjs` 与 `/srv/playground-lobby/games.json` — 不向大厅首页公开 Beta 入口）
- `/srv/bluff-cards`、`/srv/polaris-tables`、`/srv/polaris-splendor` 及其端口 `3000`–`3003`、`3100`、`36104`、`3005`
- 任何既有游戏的数据库、防火墙规则、其他分支与 `main`

---

## 4. 美术资源安装与版权边界状态

- **当前仓库与运行时基线**：14 类资源全部通过本仓库原创矢量 SVG 与 Web Audio API 离线合成音效实现 100% 可用覆盖，**0 第三方运行时依赖**、**0 外部 CDN 请求**。
- **版权限制声明**：原神官方原画版权归 **HoYoverse** 所有。`assets:sync --ack-personal-noncommercial` 仅面向个人非商业本地测试且**个人非商业声明不构成版权方公网再分发授权**，因此不得将原版原画打包入库或随公网仓库分发。
- **服务端独立素材目录就绪**：若您后续在受控内测环境中拥有合法本地素材目录，只需将其导入至 `/srv/polaris-gitcg-beta/assets-pack/` 并通过 `npm run assets:verify -- --dir /srv/polaris-gitcg-beta/assets-pack` 校验，服务端启动时会自动挂载 `/assets-pack` 并向客户端下发 `/api/assets/manifest`（无需玩家各自导入）。

---

## 5. 发布前 12 项安全核对清单

| 检查项 | 当前状态与实现依据 |
| --- | --- |
| 1. 非 root 运行 | `gitcg-beta.service` 指定 `User=polaris-playground` + `Group=polaris-playground` + `NoNewPrivileges=true` + `ProtectSystem=strict` |
| 2. 端口仅监听本机 | `HOST=127.0.0.1`、`PORT=3015`（在 `deploy/beta/gitcg-beta.service` 与 `config.ts` 中默认强绑 `127.0.0.1`） |
| 3. HTTPS 与 WSS 代理 | 通过 Caddy 主站反向代理 `/gitcg-beta/*` 与 WebSocket `upgrade`，可加 `basic_auth` 限制受邀测试者 |
| 4. 房间与身份隔离 | 6 位字母数字房间码 + 192-bit `randomBytes(24)` 会话令牌 + SHA-256 + `timingSafeEqual`（`index.ts`） |
| 5. 参数与非法行动校验 | 所有手牌/技能/调和/目标均在 `GitcgMatchSession.submitAction()` 经 `@gi-tcg/core` 校验并白名单裁剪状态与事件 |
| 6. 基础频率限制 | 默认每 IP 10 秒窗口 80 次请求、每 IP 最多 6 个房间、总房间上限 100 |
| 7. 对局超时与资源回收 | 断线保留宽限期 60s；空闲房间 30 分钟（`1800000ms`）自动 TTL 清理，60s GC 周期 |
| 8. 零敏感日志泄漏 | 核查 `packages/server/src/index.ts`：仅输出房间号与事件名，**绝不打印 `sessionToken`、`tokenHash` 或对手隐藏手牌** |
| 9. 异常退出自动重启 | `systemd` 配置 `Restart=always`、`RestartSec=3`、`StandardOutput=journal` |
| 10. 重启后失效房间提示 | 重连失败返回 `ROOM_NOT_FOUND` 与「房间不存在或服务端已重启，原对局状态无法恢复，请重新创建房间」，前端直接弹窗提示 |
| 11. AGPL 源码提供机制 | `GET /api/legal` 返回 `license: "AGPL-3.0-or-later"`、`correspondingSourceUrl` 与上游 4 项 `@gi-tcg/*@0.21.0` 清单；前端底部设有「⚖ 开源许可证与美术版权声明」弹窗 |
| 12. 不越权修改其他服务 | 独立目录 `/srv/polaris-gitcg-beta`、独立端口 `3015`、独立服务 `gitcg-beta.service`，不改动其他任何游戏权限/端口/数据库 |

---

## 6. 回滚与内测反馈方案

- **快速回滚**：`bash /srv/polaris-gitcg-beta/deploy/beta/rollback-beta.sh`（恢复上一个 `prev` 快照）或 `bash /srv/polaris-gitcg-beta/deploy/beta/rollback-beta.sh --disable-only`（立即停机并禁用 Beta 服务，配合 `sudo cp /etc/caddy/Caddyfile.bak-<STAMP> /etc/caddy/Caddyfile && sudo systemctl reload caddy`）。
- **Bug 反馈采集**：内测遇到异常时，可要求玩家记录：**房间号（如 `W4N9H4`） + 回合数 + 对战阵容 + 操作描述 + 右上角「📜 结算日志」末条序号 + 浏览器控制台报错**，管理员同步抓取 `sudo journalctl -u gitcg-beta -n 100 --no-pager`（结构化 JSON 日志）与服务端内存现状即可定位。
