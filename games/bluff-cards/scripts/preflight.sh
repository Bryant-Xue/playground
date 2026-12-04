#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# 服务器上线前自检（在你的云服务器上运行，不是在本地电脑上）
#
#   bash scripts/preflight.sh 你的域名.com
#
# 检查项：Docker、内存、磁盘、端口占用、系统防火墙、DNS 解析，以及
# 最关键的「80/443 是否真的能从公网访问」（HTTPS 证书签发依赖它）。
# ---------------------------------------------------------------------------

set -uo pipefail

DOMAIN="${1:-}"
PASS=0
FAIL=0

ok()   { printf '  \033[32m✅\033[0m %s\n' "$1"; PASS=$((PASS + 1)); }
bad()  { printf '  \033[31m❌\033[0m %s\n' "$1"; FAIL=$((FAIL + 1)); }
warn() { printf '  \033[33m⚠️\033[0m  %s\n' "$1"; }

echo
echo "Bluff Cards 服务器自检"
echo "──────────────────────────────────────────────"

# ------------------------------- 运行环境 ---------------------------------
echo "【运行环境】"
if [ "$(uname -s)" = "Linux" ]; then
  ok "操作系统：$( (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME") || uname -s )"
else
  warn "非 Linux（$(uname -s)）—— 建议在 Linux 服务器上运行"
fi

if command -v docker >/dev/null 2>&1; then
  ok "Docker 已安装：$(docker --version)"
  if docker compose version >/dev/null 2>&1; then
    ok "Docker Compose 可用：$(docker compose version --short 2>/dev/null || echo ok)"
  else
    bad "Docker Compose 不可用（需要 docker compose v2 插件）"
    echo "     安装：https://docs.docker.com/engine/install/  （含 compose 插件）"
  fi
  if docker info >/dev/null 2>&1; then
    ok "可以连接 Docker 守护进程（当前用户有权限）"
  else
    bad "无法连接 Docker 守护进程 —— 当前用户可能不在 docker 组"
    echo "     解决：sudo usermod -aG docker \$USER && newgrp docker"
  fi
else
  bad "未安装 Docker"
  echo "     一键安装：curl -fsSL https://get.docker.com | sudo sh"
fi

# --------------------------------- 资源 -----------------------------------
echo
echo "【资源】"
MEM_MB=$(free -m 2>/dev/null | awk '/^Mem:/{print $2}')
if [ -n "${MEM_MB:-}" ]; then
  if [ "$MEM_MB" -ge 900 ]; then ok "内存 ${MEM_MB} MB（本游戏空闲时约占 80 MB）"
  else warn "内存仅 ${MEM_MB} MB，构建镜像时可能吃紧，建议加 swap"; fi
fi
DISK_GB=$(df -BG / 2>/dev/null | awk 'NR==2{gsub("G","",$4); print $4}')
if [ -n "${DISK_GB:-}" ]; then
  if [ "$DISK_GB" -ge 4 ]; then ok "根分区剩余 ${DISK_GB} GB"
  else bad "根分区仅剩 ${DISK_GB} GB（镜像与构建缓存需要约 2~3 GB）"; fi
fi

# ------------------------------- 端口占用 ---------------------------------
echo
echo "【端口】"
for PORT in 80 443; do
  if command -v ss >/dev/null 2>&1; then
    HOLDER=$(ss -lntp 2>/dev/null | awk -v p=":$PORT" '$4 ~ p {print $6; exit}')
  else
    HOLDER=""
  fi
  if [ -n "$HOLDER" ]; then
    warn "端口 $PORT 已被占用：$HOLDER（如果占用者是 nginx/caddy，属正常）"
  else
    ok "端口 $PORT 空闲"
  fi
done
if command -v ss >/dev/null 2>&1 && ss -lnt 2>/dev/null | grep -q ':3000 '; then
  warn "端口 3000 已被占用 —— docker compose 会启动失败，请先释放"
else
  ok "端口 3000 空闲（容器会绑定到 127.0.0.1:3000）"
fi

# ------------------------------ 系统防火墙 --------------------------------
echo
echo "【防火墙】"
if command -v ufw >/dev/null 2>&1; then
  UFW_STATUS=$(sudo -n ufw status 2>/dev/null | head -1 || echo "unknown")
  case "$UFW_STATUS" in
    *active*) ok "ufw 已启用（记得放行 80/443：sudo ufw allow 80,443/tcp）" ;;
    *inactive*) warn "ufw 未启用" ;;
    *) warn "ufw 状态未知（需要 sudo 权限查看）" ;;
  esac
else
  ok "未检测到 ufw（若用云厂商安全组，请确认已放行 80/443）"
fi

# --------------------------------- DNS ------------------------------------
echo
echo "【DNS】"
if [ -z "$DOMAIN" ]; then
  warn "未提供域名，跳过 DNS 与公网端口检查"
  echo "     用法：bash scripts/preflight.sh 你的域名.com"
else
  SERVER_IP=$(curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null || echo "")
  RESOLVED=$(getent hosts "$DOMAIN" 2>/dev/null | awk '{print $1; exit}')
  [ -z "$RESOLVED" ] && RESOLVED=$(dig +short "$DOMAIN" A 2>/dev/null | tail -1)

  if [ -z "$RESOLVED" ]; then
    bad "$DOMAIN 无法解析 —— DNS 还没生效或记录填错"
  elif [ -n "$SERVER_IP" ] && [ "$RESOLVED" = "$SERVER_IP" ]; then
    ok "$DOMAIN → $RESOLVED（与本机公网 IP 一致）"
  else
    bad "$DOMAIN → $RESOLVED，但本机公网 IP 是 ${SERVER_IP:-未知}"
    echo "     若使用了 CDN/代理（如 Cloudflare 橙云），这里不一致是正常的"
  fi

  # --------------------- 公网可达性（HTTPS 证书签发的前提）-----------------
  echo
  echo "【公网可达性】（Let's Encrypt 签发证书必须能从外网访问 80 端口）"
  if [ -n "$SERVER_IP" ]; then
    for PORT in 80 443; do
      # 用第三方服务从公网侧探测本机端口
      RESULT=$(curl -fsS --max-time 10 "https://ports.yougetsignal.com/check-port.php" \
        -d "remoteAddress=$SERVER_IP&portNumber=$PORT" 2>/dev/null || echo "")
      if echo "$RESULT" | grep -qi "open"; then
        ok "公网可以访问 $SERVER_IP:$PORT"
      elif echo "$RESULT" | grep -qi "closed"; then
        bad "公网无法访问 $SERVER_IP:$PORT —— 请检查云厂商安全组"
      else
        warn "无法通过第三方服务检测 $PORT（可忽略，稍后用浏览器验证）"
      fi
    done
  fi
fi

# -------------------------------- 结果 ------------------------------------
echo
echo "──────────────────────────────────────────────"
printf '通过 %d 项' "$PASS"
[ "$FAIL" -gt 0 ] && printf '，\033[31m失败 %d 项\033[0m' "$FAIL"
echo
if [ "$FAIL" -eq 0 ]; then
  echo "可以继续部署：npm run deploy:env && docker compose up -d --build"
else
  echo "请先解决上面标 ❌ 的问题，再继续部署。"
fi
echo
