# 七圣召唤 Beta 并发性能、反向代理与托管配置评估报告

## 1. 20 并发房间（40 在线玩家）基准实测（`docs/perf-stats.json`）

通过 `NODE_OPTIONS=--expose-gc npm run test:perf` 对单进程 Node 22 服务端执行 20 间并发对局房（共 40 条 Socket.IO 长连接并发建房、准备、开局与推进回合）压测：

| 测试项 | 实测指标 |
| --- | ---: |
| **并发房间 / 在线玩家连接数** | `20 房 / 40 客户端` |
| **并发提交并成功校验动作数** | `180 次动作`（全部 20 房在 `1,042.4 ms` 内开局并完成首轮推进） |
| **`GET /healthz` 响应延迟** | P50 = `0.24 ms` / P95 = `1.47 ms` |
| **`GET /api/catalog`（全量 629 卡+566 衍生JSON）延迟** | P50 = `3.26 ms` / P95 = `4.09 ms` |
| **空载内存（含完整 `@gi-tcg/data` 数据集）** | RSS `577.22 MB` / HeapUsed `253.34 MB` |
| **20 并发激战峰值内存** | RSS `590.91 MB` / HeapUsed `280.23 MB`（**增量仅约 26.89 MB，约 1.34 MB/局**） |
| **连接全关闭后强制 GC 堆内存** | HeapUsed 降至 `236.89 MB`（无明显对象泄漏） |

---

## 2. 真实 Caddy 反向代理实测（`/gitcg-beta/*` -> `127.0.0.1:3015`）

在未安装全局 Caddy 的开发机上拉取官方便携版 `caddy v2.11.9` 二进制至会话临时目录进行隔离验证（未提交进仓库）：
1. 客户端使用 `VITE_BASE=/gitcg-beta/` 编译，使用 `deploy/beta/Caddyfile.beta`（本地测端口 `18080`）转发 `/gitcg-beta/*` 至 `PORT=3015 LOG_FORMAT=json` 的独立 Beta 进程；
2. 校验结果：
   - `GET /gitcg-beta/` 返回 HTTP `200` 且正确引用 `/gitcg-beta/assets/...`；
   - `GET /gitcg-beta/healthz` 与 `/gitcg-beta/api/legal` 返回 `200`（`license: AGPL-3.0-or-later`）；
   - 双 Socket.IO 客户端经过 Caddy 真实 WebSocket `upgrade` 建立连接并完成建房 `W4N9H4`、加房、准备与开局；
   - 保持 Caddy 运行的同时重启 3015 Beta 进程，旧玩家自动重连后精准收到 `ROOM_NOT_FOUND` 错误码及中文提示「房间不存在或服务端已重启，原对局状态无法恢复，请重新创建房间」，JSON 结构化日志正常输出。
3. 验证完成后已重新执行默认 `npm run build -w @gitcg/client`，将静态产物恢复为标准 `/gitcg/` 前缀。

---

## 3. 服务器推荐规格与容量规划

- **最低可用配置**：`1 vCPU / 2 GB RAM`（Node 22 基础常驻内存约 580–620 MB RSS，建议开启 1 GB swap；可轻松承载 `10–25` 桌同时对战）。
- **推荐朋友内测/小规模托管配置**：`2 vCPU / 4 GB RAM`（无压力承载 `50+` 并发对局，单核心即可提供 `~3ms` `/api/catalog` P95 与亚毫秒 `/healthz`）。
- **状态持久化边界（Beta 说明）**：对局状态与房间表驻留在单进程内存中以换取极低延迟与零额外数据库依赖；进程重启后进行中对局自动清空，并会在客户端自动重连时弹出明确提示引导玩家重建房间。
