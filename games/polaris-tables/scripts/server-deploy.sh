#!/usr/bin/env bash
# 服务器上执行：在 ~/polaris-tables-next 构建 → 冒烟 → 换上 → 重启三个服务；旧版本保留为 ~/polaris-tables-prev-<时间>
# 用法：bash ~/polaris-tables-next/scripts/server-deploy.sh
set -euo pipefail
NEXT=~/polaris-tables-next
LIVE=~/polaris-tables
STAMP=$(date +%Y%m%d-%H%M%S)
cd "$NEXT"

echo "==> 安装依赖、构建"
npm ci --no-audit --no-fund
npm run build

echo "==> 单元 + 集成测试"
npx vitest run --reporter=dot

echo "==> 冒烟：临时端口启动两款游戏"
[ -f "$LIVE/.env" ] && cp "$LIVE/.env" "$NEXT/.env"
for spec in swim:4391 pig:4392 bell:4393; do
  game=${spec%%:*}; port=${spec##*:}
  GAME=$game PORT=$port HOST=127.0.0.1 NODE_ENV=production SERVE_CLIENT_DIR=$NEXT/packages/client/dist/$game \
    node packages/server/dist/index.js > /tmp/smoke-$game.log 2>&1 &
  echo $! > /tmp/smoke-$game.pid
done
sleep 3
ok=1
for spec in swim:4391 pig:4392 bell:4393; do
  game=${spec%%:*}; port=${spec##*:}
  curl -fsS "http://127.0.0.1:$port/healthz" | grep -q "\"game\":\"$game\"" || ok=0
  curl -fsS "http://127.0.0.1:$port/" | grep -q "/$game/assets/" || ok=0
  curl -fsS "http://127.0.0.1:$port/room/ABCDEF" | grep -q "<div id=\"root\">" || ok=0
  kill "$(cat /tmp/smoke-$game.pid)" || true
done
[ $ok = 1 ] || { echo "冒烟失败，未替换线上版本"; cat /tmp/smoke-*.log; exit 1; }
echo "冒烟通过"

echo "==> 换上新版本"
if [ -d "$LIVE" ]; then mv "$LIVE" "$LIVE-prev-$STAMP"; echo "旧版本：$LIVE-prev-$STAMP"; fi
mv "$NEXT" "$LIVE"
sudo systemctl restart swim31 pig-dice bell-rush
sleep 2
systemctl is-active swim31 pig-dice bell-rush
for p in 3001 3002 3003; do curl -fsS http://127.0.0.1:$p/healthz; echo; done
echo "回滚：sudo systemctl stop swim31 pig-dice bell-rush && mv $LIVE $LIVE-bad-$STAMP && mv $LIVE-prev-$STAMP $LIVE && sudo systemctl start swim31 pig-dice bell-rush"
