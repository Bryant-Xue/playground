#!/usr/bin/env bash
set -euo pipefail

# ---------------------------------------------------------------------------
# Polaris 七圣召唤 Beta 独立部署与原子切换脚本（127.0.0.1:3015 / /gitcg-beta/）
#
# 服务器端推荐目录：
#   待发布版本: /srv/polaris-gitcg-beta-next
#   线上 Beta:  /srv/polaris-gitcg-beta
#   历史备份:   /srv/polaris-gitcg-beta-prev-<STAMP>
#
# 安全边界：
#   - 绝不触碰 /srv/playground-lobby、/srv/bluff-cards、/srv/polaris-tables 或 /etc/caddy/Caddyfile
#   - 以临时端口 4315 冒烟通过后才进行目录切换并重启 gitcg-beta.service
# ---------------------------------------------------------------------------

NEXT_DIR="${NEXT_DIR:-/srv/polaris-gitcg-beta-next}"
LIVE_DIR="${LIVE_DIR:-/srv/polaris-gitcg-beta}"
APP_PORT="${APP_PORT:-3015}"
SMOKE_PORT="${SMOKE_PORT:-4315}"
SERVICE_NAME="${SERVICE_NAME:-gitcg-beta}"
SERVICE_USER="${SERVICE_USER:-polaris-playground}"
STAMP="$(date +%Y%m%d-%H%M%S)"
VITE_BASE="${VITE_BASE:-/gitcg-beta/}"

if [ ! -d "$NEXT_DIR" ]; then
  NEXT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
fi

cd "$NEXT_DIR"
echo "==> [1/6] 环境检查 ($NEXT_DIR)"
NODE_MAJOR="$(node -v | sed 's/v\([0-9]*\).*/\1/')"
[ "$NODE_MAJOR" -ge 22 ] || { echo "需要 Node >= 22，当前 $(node -v)" >&2; exit 1; }
if command -v free >/dev/null 2>&1; then
  free -m
fi
if ss -tuln 2>/dev/null | grep -qE ":${APP_PORT}\b" && ! systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
  echo "端口 ${APP_PORT} 已被其他进程占用，中止部署" >&2
  exit 1
fi

echo "==> [2/6] 安装依赖并构建 (VITE_BASE=$VITE_BASE)"
npm ci --no-audit --no-fund
VITE_BASE="$VITE_BASE" npm run build

for f in packages/server/vendor/vendor-gitcg.mjs packages/shared/dist/index.js packages/server/dist/index.js packages/client/dist/index.html; do
  [ -f "$f" ] || { echo "缺少构建产物: $f" >&2; exit 1; }
done

echo "==> [3/6] 保留已有 .env / 本地授权 assets-pack（如存在）"
[ -f "$LIVE_DIR/.env" ] && cp "$LIVE_DIR/.env" "$NEXT_DIR/.env" || true
if [ -d "$LIVE_DIR/assets-pack" ] && [ ! -d "$NEXT_DIR/assets-pack" ]; then
  cp -a "$LIVE_DIR/assets-pack" "$NEXT_DIR/assets-pack"
fi

echo "==> [4/6] 临时端口 ${SMOKE_PORT} 冒烟测试"
PORT="$SMOKE_PORT" HOST=127.0.0.1 NODE_ENV=production LOG_FORMAT=json \
  SERVE_CLIENT_DIR="$NEXT_DIR/packages/client/dist" \
  node packages/server/dist/index.js > "/tmp/gitcg-beta-smoke-${STAMP}.log" 2>&1 &
SMOKE_PID=$!
trap 'kill "$SMOKE_PID" >/dev/null 2>&1 || true' EXIT

HEALTHY=0
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${SMOKE_PORT}/healthz" | grep -q '"version":"v7.1.0"'; then
    HEALTHY=1
    break
  fi
  sleep 1
done

if [ "$HEALTHY" -ne 1 ] || \
   ! curl -fsS "http://127.0.0.1:${SMOKE_PORT}/" | grep -q "$VITE_BASE" || \
   ! curl -fsS "http://127.0.0.1:${SMOKE_PORT}/api/legal" | grep -q 'AGPL-3.0'; then
  echo "冒烟失败，未替换线上 Beta 目录" >&2
  cat "/tmp/gitcg-beta-smoke-${STAMP}.log" >&2 || true
  exit 1
fi
kill "$SMOKE_PID" >/dev/null 2>&1 || true
trap - EXIT
echo "冒烟通过"

echo "==> [5/6] 原子切换部署目录并设定非 root 属主"
if [ "$NEXT_DIR" != "$LIVE_DIR" ]; then
  if [ -d "$LIVE_DIR" ]; then
    sudo mv "$LIVE_DIR" "${LIVE_DIR}-prev-${STAMP}"
    echo "已备份旧版本至: ${LIVE_DIR}-prev-${STAMP}"
  fi
  sudo mv "$NEXT_DIR" "$LIVE_DIR"
fi
if id "$SERVICE_USER" >/dev/null 2>&1; then
  sudo chown -R "${SERVICE_USER}:${SERVICE_USER}" "$LIVE_DIR"
fi

echo "==> [6/6] 安装并重启 ${SERVICE_NAME}.service"
sudo cp "${LIVE_DIR}/deploy/beta/gitcg-beta.service" "/etc/systemd/system/${SERVICE_NAME}.service"
sudo systemctl daemon-reload
sudo systemctl enable "${SERVICE_NAME}" >/dev/null 2>&1 || true
sudo systemctl restart "${SERVICE_NAME}"

for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/healthz" >/dev/null 2>&1; then
    echo "Beta 服务上线成功: $(curl -fsS "http://127.0.0.1:${APP_PORT}/healthz")"
    echo "快捷回滚: bash ${LIVE_DIR}/deploy/beta/rollback-beta.sh"
    exit 0
  fi
  sleep 1
done

sudo journalctl -u "${SERVICE_NAME}" -n 40 --no-pager || true
exit 1
