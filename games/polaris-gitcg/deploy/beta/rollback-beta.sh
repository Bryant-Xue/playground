#!/usr/bin/env bash
set -euo pipefail

# Beta 回滚脚本：停止隔离 Beta 进程（或 systemd 服务）并以默认 /gitcg/ 前缀重编前端构建产物
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GITCG_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$GITCG_ROOT"

if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet gitcg-beta 2>/dev/null; then
  sudo systemctl stop gitcg-beta
fi

echo "[rollback-beta] Rebuilding client with default VITE_BASE=/gitcg/..."
unset VITE_BASE
npm run build -w @gitcg/client
echo "[rollback-beta] Done. Main Polaris production config untouched."
