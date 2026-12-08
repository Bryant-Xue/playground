# 七圣召唤 v7.1.0 Beta 内测部署与回滚说明

本目录提供与 Polaris 线上生产环境（`/srv/playground-lobby`、`/bluff/`、`/swim/`、`/pig/`、`/bell/`、`/splendor/` 及未来 `/gitcg/`）完全隔离的 Beta 内测部署方案：

- **独立部署目录**: `/srv/polaris-gitcg-beta`（待切版本暂存 `/srv/polaris-gitcg-beta-next`，历史快照 `/srv/polaris-gitcg-beta-prev-<STAMP>`）
- **独立监听端口**: `127.0.0.1:3015`（绝不直接暴露公网，仅通过本机 Caddy 反向代理接入 HTTPS/WSS）
- **独立子路径**: `/gitcg-beta/`（前端以 `VITE_BASE=/gitcg-beta/` 构建，不向大厅 `games.json` 公开入口，推荐在 Caddy 中启用 `basic_auth` 限制受邀测试者访问）
- **独立运行账号**: 非 root 用户 `polaris-playground`（配备 `NoNewPrivileges=true`、`ProtectSystem=strict`、`PrivateTmp=true`、`Restart=always`）

---

## 1. 上线前主机环境检查（关键）

由于服务端常驻包含 `@gi-tcg/data` 全量卡牌库，空载进程约占用 **577 MB RSS / 253 MB Heap**（20 并发房峰值约 **591 MB RSS / 280 MB Heap**）。上线前请务必在目标服务器确认内存与 Swap：

```bash
free -m && df -h /
sudo ss -tulnp | grep -E ':(3000|3001|3002|3003|3005|3015|3100|36104)\b' || true
```

如服务器物理内存低于 `1.5 GB`，需确认至少已启用 `2 GB` Swap，否则建议先扩充 Swap 后再启用 `gitcg-beta.service`。

---

## 2. 原子部署步骤（需确认后执行）

1. 上传锁定标签 `gitcg-v7.1.0-beta.1` 的干净代码至 `/srv/polaris-gitcg-beta-next` 并执行：
   ```bash
   chmod +x /srv/polaris-gitcg-beta-next/deploy/beta/*.sh
   bash /srv/polaris-gitcg-beta-next/deploy/beta/deploy-beta.sh
   ```
2. 备份并更新 `/etc/caddy/Caddyfile`（向主站块内追加 `deploy/beta/Caddyfile.beta.snippet`，可选启用 `basic_auth`）：
   ```bash
   sudo cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-$(date +%Y%m%d-%H%M%S)"
   sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
   ```

---

## 3. 回滚与停机方案

- **恢复上一个 Beta 快照**：
  ```bash
  bash /srv/polaris-gitcg-beta/deploy/beta/rollback-beta.sh
  ```
- **紧急下线 Beta（不影响任何正式服务）**：
  ```bash
  bash /srv/polaris-gitcg-beta/deploy/beta/rollback-beta.sh --disable-only
  ```
  随后从 `/etc/caddy/Caddyfile` 还原备份并执行 `sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`。
- **服务端重启提示**：对局状态仅保存在内存中；若服务进程重启，正在重连的浏览器客户端会收到 `ROOM_NOT_FOUND` 与提示「房间不存在或服务端已重启，原对局状态无法恢复，请重新创建房间」。
