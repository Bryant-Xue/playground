#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Bluff Cards 服务器部署脚本（直接跑 Node，不使用 Docker）
#
#   bash scripts/server-deploy.sh playground.polaris-vi.org
#
# 幂等：重复执行会重新构建并重启服务，不会破坏已有配置。
# 已在 Debian 13 / 1 核 943MB 内存的机器上实测通过。
#
# 做四件事：
#   1. 确保 Node 22 已安装（内存过小时自动加 swap）
#   2. 安装依赖并构建（shared → server → client）
#   3. 生成 .env（随机 SESSION_SECRET）+ 安装 systemd 服务并启动
#   4. 安装配置 Caddy，自动申请 Let's Encrypt 证书
# ---------------------------------------------------------------------------

set -euo pipefail

DOMAIN="${1:-}"
APP_PORT="${APP_PORT:-3000}"
PROJECT_DIR="${PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"

RED='\033[31m'; GREEN='\033[32m'; YELLOW='\033[33m'; BOLD='\033[1m'; NC='\033[0m'
step() { printf "\n${BOLD}▶ %s${NC}\n" "$1"; }
ok()   { printf "  ${GREEN}✅${NC} %s\n" "$1"; }
info() { printf "  •  %s\n" "$1"; }
warn() { printf "  ${YELLOW}⚠️${NC}  %s\n" "$1"; }
fail() { printf "  ${RED}❌ %s${NC}\n" "$1" >&2; exit 1; }

[ -n "$DOMAIN" ] || fail "请传入域名，例如：bash scripts/server-deploy.sh playground.polaris-vi.org"

printf "\n${BOLD}Bluff Cards 部署（原生 Node）${NC}\n"
printf "  域名：%s\n  项目：%s\n  用户：%s\n" "$DOMAIN" "$PROJECT_DIR" "$(id -un)"

cd "$PROJECT_DIR"

# ===========================================================================
step "1/6 检查系统与 Node"
# ===========================================================================
(. /etc/os-release 2>/dev/null && info "系统：$PRETTY_NAME") || info "系统：$(uname -s)"
info "内存：$(free -m 2>/dev/null | awk '/^Mem:/{print $2" MB"}')　磁盘剩余：$(df -h / | awk 'NR==2{print $4}')"

if ! command -v node >/dev/null 2>&1; then
  info "未检测到 Node，开始安装 Node 22 LTS…"
  curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
  sudo bash /tmp/nodesource_setup.sh >/dev/null 2>&1
  sudo apt-get install -y nodejs >/dev/null 2>&1
fi
NODE_MAJOR=$(node -v | sed 's/v\([0-9]*\).*/\1/')
[ "$NODE_MAJOR" -ge 20 ] || fail "Node 版本过低（$(node -v)），本项目需要 >= 20"
ok "Node $(node -v) / npm $(npm -v)"

SWAP_MB=$(free -m | awk '/^Swap:/{print $2}')
MEM_MB=$(free -m | awk '/^Mem:/{print $2}')
if [ "${SWAP_MB:-0}" -lt 512 ] && [ "${MEM_MB:-0}" -lt 1500 ]; then
  warn "内存小且无 swap，正在创建 2GB swap 以防构建失败…"
  sudo fallocate -l 2G /swapfile 2>/dev/null || sudo dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
  sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  ok "swap 已启用（$(free -m | awk '/^Swap:/{print $2}') MB）"
fi

# ===========================================================================
step "2/6 安装依赖并构建"
# ===========================================================================
info "npm ci …"
npm ci --no-audit --no-fund 2>&1 | tail -3
info "npm run build …（首次约 40 秒）"
npm run build 2>&1 | tail -8

for artifact in packages/shared/dist/index.js packages/server/dist/index.js packages/client/dist/index.html; do
  [ -f "$artifact" ] || fail "构建产物缺失：$artifact"
done
ok "构建完成（shared / server / client）"

# ===========================================================================
step "3/6 生成环境变量"
# ===========================================================================
if [ ! -f .env ]; then
  node scripts/deploy.mjs env >/dev/null
  ok ".env 已生成（随机 SESSION_SECRET）"
else
  ok ".env 已存在"
fi
if grep -qE '^SESSION_SECRET=(change-me|please-change|dev-only|)$' .env; then
  fail ".env 里的 SESSION_SECRET 无效，请执行：node scripts/deploy.mjs env"
fi
grep -q '^NODE_ENV=production' .env || sed -i 's|^NODE_ENV=.*|NODE_ENV=production|' .env
# 安全加固：应用只监听本机，公网流量一律经 Caddy，
# 避免云安全组误放行 3000 端口时绕过 HTTPS 直连后端。
sed -i 's|^HOST=.*|HOST=127.0.0.1|' .env
ok "配置就绪（运行环境 production，仅监听 127.0.0.1）"

# ===========================================================================
step "4/6 安装 systemd 服务并启动"
# ===========================================================================
node scripts/deploy.mjs systemd | sudo tee /etc/systemd/system/bluff-cards.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable bluff-cards >/dev/null 2>&1
sudo systemctl restart bluff-cards

HEALTHY=0
for _ in $(seq 1 30); do
  if curl -fsS --max-time 3 "http://127.0.0.1:${APP_PORT}/healthz" >/dev/null 2>&1; then HEALTHY=1; break; fi
  sleep 2
done
if [ "$HEALTHY" -ne 1 ]; then
  sudo journalctl -u bluff-cards -n 40 --no-pager
  fail "服务启动后健康检查未通过（日志见上方）"
fi
ok "服务已启动：$(curl -fsS "http://127.0.0.1:${APP_PORT}/healthz")"
info "开机自启：$(systemctl is-enabled bluff-cards 2>/dev/null || echo unknown)"

# ===========================================================================
step "5/6 配置 Caddy（自动 HTTPS）"
# ===========================================================================
if ! command -v caddy >/dev/null 2>&1; then
  info "安装 Caddy…"
  sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg >/dev/null 2>&1
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | sudo gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -qq
  sudo apt-get install -y caddy >/dev/null 2>&1
fi
ok "Caddy $(caddy version | head -1 | cut -d' ' -f1)"

# 踩坑记录：Caddy 以 caddy 用户运行，日志目录必须由该用户可写。
# 曾出现「日志文件被 root 创建成 600，导致 Caddy 启动失败」的情况。
sudo install -d -o caddy -g caddy -m 0750 /var/log/caddy
sudo find /var/log/caddy -maxdepth 1 -type f ! -user caddy -delete 2>/dev/null || true

# 站点已改为「游戏大厅 + 子路径」结构（Caddyfile 由 /srv/playground-lobby/deploy/Caddyfile 管理），
# 这种情况下绝不能用单游戏模板覆盖它，否则大厅和 /bluff/ 路由会全部丢失。
if sudo grep -q 'handle_path /bluff/\*' /etc/caddy/Caddyfile 2>/dev/null; then
  info "检测到游戏大厅的 Caddyfile（/bluff/ 子路径），保留不覆盖"
else
  sudo cp deploy/Caddyfile.example /etc/caddy/Caddyfile
  sudo sed -i "s|bluff\.example\.com|${DOMAIN}|g" /etc/caddy/Caddyfile
  sudo sed -i "s|reverse_proxy 127\.0\.0\.1:3000|reverse_proxy 127.0.0.1:${APP_PORT}|g" /etc/caddy/Caddyfile
fi

if ! sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile || true
  fail "Caddyfile 校验失败"
fi
ok "Caddyfile 校验通过"

sudo systemctl enable caddy >/dev/null 2>&1 || true
sudo systemctl restart caddy
sleep 5
if ! systemctl is-active --quiet caddy; then
  sudo journalctl -u caddy -n 40 --no-pager
  fail "Caddy 启动失败（日志见上方）"
fi
ok "Caddy 已启动（监听 80 / 443）"

# ===========================================================================
step "6/6 等待证书签发并验证"
# ===========================================================================
info "等待 Let's Encrypt 签发 https://${DOMAIN} …"
CERT_OK=0
for _ in $(seq 1 40); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 6 \
    --resolve "${DOMAIN}:443:127.0.0.1" "https://${DOMAIN}/healthz" 2>/dev/null || echo 000)
  if [ "$CODE" = "200" ]; then CERT_OK=1; break; fi
  sleep 3
done

echo
if [ "$CERT_OK" -eq 1 ]; then
  ok "HTTPS 已生效"
  printf "\n  首页         https://%s/\n" "$DOMAIN"
  printf "  健康检查     https://%s/healthz\n" "$DOMAIN"
  printf "  邀请链接     https://%s/room/<房间号>\n" "$DOMAIN"
else
  warn "还没拿到证书，常见原因："
  printf "     1) 云厂商安全组未放行 80/443（最常见）\n"
  printf "     2) DNS 未指向本机公网 IP\n"
  printf "     3) 80/443 被其它 web 服务占用\n"
  printf "     排查：sudo journalctl -u caddy -n 60 --no-pager\n"
fi

echo
printf "${BOLD}常用运维命令${NC}\n"
printf "  应用日志     sudo journalctl -u bluff-cards -f\n"
printf "  应用重启     sudo systemctl restart bluff-cards\n"
printf "  更新代码     git pull && npm ci && npm run build && sudo systemctl restart bluff-cards\n"
printf "  Caddy 日志   sudo journalctl -u caddy -f\n"
printf "  健康检查     curl -s https://%s/healthz\n" "$DOMAIN"
echo
printf "${GREEN}${BOLD}部署完成 ✅${NC}  手机用流量打开 https://%s 与朋友开一局验证。\n\n" "$DOMAIN"
