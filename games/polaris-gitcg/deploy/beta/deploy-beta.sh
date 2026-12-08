#!/usr/bin/env bash
set -euo pipefail

# 独立 Beta 构建与启动脚本（绝不覆盖正式版端口 3005 或 lobby/games.json）
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GITCG_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$GITCG_ROOT"

export VITE_BASE="${VITE_BASE:-/gitcg-beta/}"
export PORT="${PORT:-3015}"
export HOST="${HOST:-127.0.0.1}"
export NODE_ENV="${NODE_ENV:-production}"
export LOG_FORMAT="${LOG_FORMAT:-json}"

echo "[deploy-beta] Building server vendor + shared + server + client (VITE_BASE=$VITE_BASE)..."
npm run build

echo "[deploy-beta] Note: Run rollback-beta.sh after testing or rebuild client without VITE_BASE to restore default /gitcg/ prefix."
echo "[deploy-beta] Starting isolated GITCG Beta server on ${HOST}:${PORT}..."
exec node packages/server/dist/index.js
