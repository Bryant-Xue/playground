# Polaris 游乐场 · 游戏大厅

线上：https://playground.polaris-vi.org/

| 路径 | 内容 |
|---|---|
| `/` | 大厅（静态页，Caddy 直接托管 `/srv/playground-lobby/public`） |
| `/lobby-api/*` | 大厅后端 `server.mjs`（systemd `playground-lobby`，127.0.0.1:3100，零依赖） |
| `/bluff/*` | 吹牛扑克（systemd `bluff-cards`，127.0.0.1:3000） |
| `/swim/*` | 游泳31（systemd `swim31`，127.0.0.1:3001） |
| `/pig/*` | 贪心猪（systemd `pig-dice`，127.0.0.1:3002） |
| `/bell/*` | 夜市抢铃（systemd `bell-rush`，127.0.0.1:3003） |
| `/splendor/*` | 璀璨宝石（systemd `polaris-splendor`，127.0.0.1:36104） |
| `/uno/*` | UNO 纸牌（systemd `uno`，127.0.0.1:3004） |
| `/gitcg/*` | 七圣召唤（systemd `gitcg`，127.0.0.1:3005，AGPL-3.0 独立服务） |

## 加一个新游戏

1. **游戏本身**：独立目录、独立 systemd 服务、独立端口（如 3001）。前端要能部署在子路径下
   （Vite `base: '/xxx/'`、Socket.IO `path: '/xxx/socket.io'`、PWA `scope`/`start_url` 为 `/xxx/`，
   所有站内绝对路径都拼上前缀——可参考吹牛扑克的 `packages/client/src/lib/base.ts`）。
   服务端不用改，Caddy 会去掉前缀。
2. **`/etc/caddy/Caddyfile`**：照着「新游戏模板」加一段 `redir` + `handle_path /xxx/*`，然后
   `sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`。
3. **`/srv/playground-lobby/games.json`**：在 `games` 里追加一项。大厅后端每 10 秒检查文件变化，**不用重启**。
   可选：封面放到 `public/covers/xxx.svg`；不配 `cover` 会按 `accent` 自动生成几何封面。

### games.json 字段

| 字段 | 说明 |
|---|---|
| `id` | 唯一标识（英文） |
| `name` / `subtitle` | 游戏名 / 副标题（英文名） |
| `path` | 游戏入口，如 `/bluff/` |
| `summary` | 一句话介绍 |
| `players` | `{ "min": 2, "max": 6 }` |
| `duration` | 时长文字，如 `10–20 分钟` |
| `tags` | 标签数组；含「AI」显示星光图标，含「电脑」显示机器人图标 |
| `accent` | 主题色（卡片光晕、标签颜色） |
| `cover` | 封面路径（相对 `public/`），可省略 |
| `health.url` | 健康检查地址（服务器内网地址即可）；非 2xx、`ok:false` 或 2.5 秒超时 → 显示「维护中」 |
| `health.roomsField` | 健康检查 JSON 里房间数的字段名（支持 `a.b` 写法） |
| `room.pattern` | 房间号正则（快速加入时用来判断属于哪个游戏） |
| `room.lookup` | 查房间是否存在的地址，`{code}` 会被替换；200 = 存在，404 = 不存在 |
| `room.url` | 房间页面地址模板，如 `/bluff/room/{code}` |
| `maintenance` | 手动设为 `true` 即强制显示「维护中」 |

## 测试

```bash
# 本地：起吹牛扑克(4300) + 大厅后端(4310) + Caddy(8080, 用生产 Caddyfile 改写)
node tools/local-caddyfile.mjs > /tmp/Caddyfile.local && caddy run --config /tmp/Caddyfile.local
npx playwright test                                    # 桌面 + 360×640 两套
BASE_URL=https://playground.polaris-vi.org LIVE=1 npx playwright test   # 线上只读实测
node tools/shots.mjs https://playground.polaris-vi.org shots            # 截图
```
