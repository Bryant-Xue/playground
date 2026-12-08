#!/usr/bin/env bash
set -euo pipefail

# ---------------------------------------------------------------------------
# Polaris 七圣召唤 Beta 回滚脚本：
#   默认：停止 gitcg-beta，若存在最新 prev 快照则恢复；否则保留停机状态
#   --disable-only：仅停止并禁用 gitcg-beta（不恢复旧版）
#   --local-client：本机开发验证后将前端构建恢复为默认 /gitcg/ 前缀
# ---------------------------------------------------------------------------

LIVE_DIR="${LIVE_DIR:-/srv/polaris-gitcg-beta}"
SERVICE_NAME="${SERVICE_NAME:-gitcg-beta}"
MODE="${1:-auto}"
STAMP="$(date +%Y%m%d-%H%M%S)"

if [ "$MODE" = "--local-client" ]; then
  GITCG_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
  cd "$GITCG_ROOT"
  unset VITE_BASE
  npm run build -w @gitcg/client
  echo "[rollback-beta] 已将本地 @gitcg/client 构建恢复为默认 /gitcg/ 前缀"
  exit 0
fi

echo "[rollback-beta] 停止 ${SERVICE_NAME}.service..."
sudo systemctl stop "${SERVICE_NAME}" || true

if [ "$MODE" = "--disable-only" ]; then
  sudo systemctl disable "${SERVICE_NAME}" >/dev/null 2>&1 || true
  echo "[rollback-beta] 已停机并禁用 ${SERVICE_NAME}（未改动其他 Polaris 服务）"
  exit 0
fi

LATEST_PREV="$(ls -1dt "${LIVE_DIR}-prev-"* 2>/dev/null | head -n 1 || true)"
if [ -n "$LATEST_PREV" ] && [ -d "$LATEST_PREV" ]; then
  echo "[rollback-beta] 恢复快照: $LATEST_PREV -> $LIVE_DIR"
  if [ -d "$LIVE_DIR" ]; then
    sudo mv "$LIVE_DIR" "${LIVE_DIR}-bad-${STAMP}"
  fi
  sudo mv "$LATEST_PREV" "$LIVE_DIR"
  sudo systemctl start "${SERVICE_NAME}"
  curl -fsS http://127.0.0.1:3015/healthz && echo
  echo "[rollback-beta] 快照恢复并重启完成"
else
  echo "[rollback-beta] 未发现 ${LIVE_DIR}-prev-* 快照，保持 ${SERVICE_NAME} 处于停止状态"
fi
