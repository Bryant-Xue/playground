# 🃏 Bluff Cards（吹牛扑克）

一款可直接在浏览器里和朋友们实时对战的**多人在线吹牛扑克**游戏。

出牌、撒谎、质疑、揭牌、收牌 —— 全部规则由服务器权威判定，
客户端无法通过修改代码作弊。支持 2～6 人，桌面端与手机端自适应，可作为 PWA 安装到主屏幕。

```
打开网页 → 输入昵称 → 创建 / 加入房间 → 房主设置规则 → 全员准备 → 开始游戏
```


---

## 🚀 部署路线图：先选一条路

三条路都能让朋友通过互联网加入，按「省事程度」排序：

| 方案 | 耗时 | 花费 | 适合 | 需要你准备 |
| --- | --- | --- | --- | --- |
| **A. 内网穿透**（Cloudflare Tunnel） | ~5 分钟 | 免费 | 先和朋友试玩，不想折腾 | 一个免费 Cloudflare 账号 + 自己的电脑开着 |
| **B. 托管平台**（Render / Fly.io） | ~15 分钟 | 免费～$5/月 | 想长期稳定、不想运维 | GitHub 账号 + 平台账号 |
| **C. 云服务器 + Docker** | ~40 分钟 | $4～10/月 | 想要自己的域名、完全可控 | 服务器 + 域名（见下方「互联网部署」） |

无论选哪条，**部署前都先跑一次自检**：

```bash
npm run deploy:env     # 生成 .env 并写入随机 SESSION_SECRET
npm run deploy:check   # 检查构建产物与关键配置，全部 ✅ 才能上线
```

### 方案 A：内网穿透（最快，5 分钟）

不用买服务器，用 Cloudflare 的免费隧道把本机 3000 端口暴露到公网并自动带 HTTPS：

```bash
npm run build
npm start                       # 先确认本地 http://localhost:3000 能打开

# 另开一个终端
brew install cloudflared        # macOS；Windows/Linux 见 Cloudflare 文档
cloudflared tunnel --url http://localhost:3000
```

命令会打印一个 `https://xxxx-xxxx.trycloudflare.com` 地址，把它发给朋友即可。
**手机用 4G/5G 打开这个地址就能对战**（这是验证「真正互联网联机」最快的方式）。

> 注意：地址是临时的，关掉命令就失效；你的电脑需要保持开机。
> 房间状态在内存中，所以本机进程一重启，进行中的房间就没了。

### 方案 B：托管平台（15 分钟，推荐长期使用）

仓库里已经准备好 `render.yaml` 与 `fly.toml`，两条都只需连一次仓库：

**Render**

1. 把代码推到 GitHub（见下方「推到 GitHub」）。
2. Render 控制台 → **New → Blueprint** → 选择该仓库 → **Apply**。
3. 在环境变量里把 `SESSION_SECRET` 填成 `npm run deploy:env` 生成的那串随机值。
4. 部署完成后拿到 `https://<名字>.onrender.com`，手机直接访问即可。

**Fly.io**

```bash
curl -L https://fly.io/install.sh | sh
fly auth signup                 # 或 fly auth login
fly launch --no-deploy --copy-config --name <你的应用名>
fly secrets set SESSION_SECRET=$(node scripts/deploy.mjs secret)
fly deploy
```

两种平台都**必须保持单实例**（`numInstances: 1` / 不执行 `fly scale count`），
原因见「服务端重启与状态持久化」。

### 方案 C：自己的云服务器（已实测流程）

项目已在一台 **Debian 13 / 1 核 / 943MB 内存** 的机器上完整跑通，域名 `playground.polaris-vi.org`，
HTTPS 由 Caddy 自动签发。**全程只需要一条命令**：

```bash
# 1) 把代码传到服务器（任选一种）
#    a. 用 git（推荐）
git clone <你的仓库地址> ~/bluff-cards && cd ~/bluff-cards
#    b. 没有 git 仓库时，从本地直接推（本机执行，注意 --exclude 与绝对路径 -i）
tar czf - --exclude=node_modules --exclude=.git --exclude=dist --exclude=.env . \
  | ssh 用户名@服务器 'mkdir -p ~/bluff-cards && tar xzf - -C ~/bluff-cards'

# 2) 一条命令完成全部部署
cd ~/bluff-cards
bash scripts/server-deploy.sh 你的域名.com
```

脚本会自动完成：安装 Node 22 → 内存不足时加 2GB swap → `npm ci` → 构建 →
生成随机 `SESSION_SECRET` → 安装 systemd 服务并开机自启 → 安装配置 Caddy →
申请 Let's Encrypt 证书 → 验证 HTTPS。**幂等**，重复执行即「更新发布」。

部署完成后可用 `bash scripts/preflight.sh 你的域名.com` 复检。

#### 实测中踩到的坑（脚本已内置处理）

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| Caddy 启动失败：`open /var/log/caddy/xxx.log: permission denied` | Caddy 以 `caddy` 用户运行，而日志文件曾被 root 创建成 `600` | `sudo install -d -o caddy -g caddy -m 0750 /var/log/caddy` 并删除旧的 root 文件 |
| 构建时内存不足 | 1GB 内存机器跑 `npm ci` + 构建 | 脚本检测到内存 < 1.5GB 且无 swap 时自动创建 2GB swap |
| `npm ci` / 构建报权限错误 | 之前用 `sudo` 跑过脚本，文件变成 root 所有 | `sudo chown -R $USER:$USER ~/bluff-cards` |
| SSH 提示 `no identity pubkey loaded` | `ssh -i` 用了**相对路径** | 永远给 `-i` 传绝对路径 |
| 本地 DNS 把域名解析成 `198.18.x.x` | 本机代理的 fake-IP 模式 | 用 `ssh -o ProxyCommand=none` 或 `curl --resolve` 绕过 |

#### 常用运维命令

```bash
sudo journalctl -u bluff-cards -f          # 应用日志
sudo systemctl restart bluff-cards         # 重启应用
git pull && npm ci && npm run build && sudo systemctl restart bluff-cards   # 更新发布
sudo journalctl -u caddy -f                # Caddy 日志
curl -s https://你的域名/healthz            # 健康检查
```

### 推到 GitHub（方案 B/C 都需要）

本仓库已经在本地初始化好 git 并提交完毕，只差一个远程地址：

```bash
# 在 GitHub 上新建一个空仓库（不要勾选 README/.gitignore），然后：
git remote add origin git@github.com:<你的用户名>/bluff-cards.git
git push -u origin main
```

### 先在同一 WiFi 下试玩（零配置）

```bash
npm run build && npm start
npm run ip        # 打印局域网地址，例如 http://192.168.1.20:3000
```

手机连同一个 WiFi，用上面的地址打开即可（无需任何账号或配置）。

---

## 目录

- [部署路线图](#-部署路线图先选一条路)
- [功能一览](#功能一览)
- [技术架构](#技术架构)
- [项目结构](#项目结构)
- [游戏规则](#游戏规则)
- [快速开始（本地）](#快速开始本地)
- [开发模式](#开发模式)
- [生产构建](#生产构建)
- [自动化测试](#自动化测试)
- [互联网部署](#互联网部署)
- [环境变量](#环境变量)
- [服务端重启与日志](#服务端重启与日志)
- [安全与防作弊说明](#安全与防作弊说明)
- [已知限制](#已知限制)
- [需要你手动完成的步骤](#需要你手动完成的步骤)

---

## 2026-11 牌桌版更新

| 分类 | 变化 |
| --- | --- |
| 牌桌 | 椭圆牌桌，玩家按入座顺序顺时针就坐（= 真实出牌顺序），庄家（房主）固定坐在最上方；等待房间里就能看到座位 |
| 动画 | 开局发牌从桌面中央飞向每位玩家；出牌时牌从头像飞出、背面朝上散落叠放（张数与真实牌堆一致）；揭牌后整堆牌飞向收牌者；当前出牌者头像高亮并带倒计时环 |
| 手牌 | 斗地主式叠放，多排自适应；选中的牌上浮、金边高亮、轻微上下晃动；支持左右划动连续选牌 |
| 互动 | 点击他人头像发送所有人可见的道具：玫瑰、卡布奇诺、干杯、么么哒、点赞、鸡蛋、番茄、拖鞋、炸弹（各有飞行与命中特效）；点击自己头像发送快捷语气泡 |
| 声音 | Web Audio 实时合成的音效（选牌、发牌、落桌、揭牌、说谎/属实、收牌、胜负、各道具）与生成式酒廊爵士配乐，右上角可分别开关 |
| 后端 | 房主退出（主动退出或断线超时）立即销毁房间；对局中途离开不再丢牌、不卡死；重连后正确恢复在线状态；长时间无人操作的房间自动关闭；房间总数 / 单地址房间数 / 创建频率 / 互动频率限制；同名玩家自动加序号；发布更新时通知所有房间；安全响应头 |

## 功能一览

| 分类 | 能力 |
| --- | --- |
| 房间 | 6 位易输入房间码（已剔除 `0/O/1/I`）、邀请链接、房主自动接任、移除玩家、关闭房间、满员拦截 |
| 配置 | 1～10 副牌、任意启用点数、大小王开关、两种发牌模式、质疑 5/8/10/15/20 秒（出牌张数不限） |
| 对局 | 服务器洗牌发牌、随机起始玩家、**回合宣称（起手定点数、跟牌不得改口）**、限时质疑、揭牌公示、牌堆累计与收牌、胜负判定、重开一局 |
| 联网 | WebSocket（Socket.IO，WebSocket 优先 + 长轮询兜底）、幂等出牌请求、并发质疑只结算一次、断线 60 秒保留席位、刷新页面恢复对局 |
| 界面 | 深绿毛毡牌桌、扑克牌背面/正面动画、倒计时环、揭牌公示层、胜利彩带、触控友好按钮 |
| 手牌展示 | **按点数分组的整行多排铺满**（40 张手牌 2~3 排可见），另有**文字版手牌目录**（点数 / 张数 / 具体牌面 / 合计），两种视图共享选中状态 |
| 跨平台 | PWA Manifest + Service Worker + 应用图标，可安装到 iOS / Android / macOS / Windows 主屏幕 |

---

## 技术架构

```
┌─────────────────────────── 浏览器（React + Vite + Tailwind, PWA）───────────────────────────┐
│  只渲染服务端下发的 GameView；从不自行推断游戏结果                                          │
│  会话保存在 sessionStorage（playerId + sessionToken）→ 刷新页面走 room:resume 恢复席位       │
└───────────────────────────────────────────┬─────────────────────────────────────────────────┘
                                            │ Socket.IO（WebSocket）
┌───────────────────────────────────────────▼─────────────────────────────────────────────────┐
│                         Express + Socket.IO 服务端（Server-Authoritative）                   │
│  ┌──────────────────────────────────────────────────────────────────────────────────────┐  │
│  │  房间层 RoomStore（内存）：玩家/房主/准备/配置/定时器/断线保留/空闲回收                 │  │
│  └───────────────────────────────────────┬──────────────────────────────────────────────┘  │
│  ┌───────────────────────────────────────▼──────────────────────────────────────────────┐  │
│  │  纯函数规则引擎（@bluff-cards/shared）：createGame / playCards / applyChallenge /      │  │
│  │  declineChallenge / advanceAfterReveal / handleTimeout / buildView                    │  │
│  │  零 I/O、随机源可注入 → 可完整单元测试、牌局可复现                                     │  │
│  └──────────────────────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
```

**为什么这样设计**

- **共享模块放规则**：前后端共用同一份类型与规则，杜绝「两端理解不一致」。
- **纯函数引擎**：规则不依赖框架与网络，因此可以像数学函数一样被测试；随机数通过注入的 `Rng` 提供，测试里用固定种子即可复现牌局。
- **`buildView()` 是唯一的信息出口**：发给某个客户端的数据由它投影生成，其他玩家的手牌在这个结构里**根本不存在**，而不是靠前端 CSS 隐藏。
- **服务器权威**：真假判定、质疑仲裁、收牌、胜负全部在服务端完成，客户端只能提交操作请求。
- **定时全部由服务端驱动**：质疑倒计时、出牌超时、揭牌公示都用服务端时钟，客户端只做「剩余时间」的可视化。

**技术选型说明**

| 选择 | 理由 |
| --- | --- |
| Socket.IO 而非原生 WebSocket | 自带房间、自动重连、ack 应答、长轮询兜底，正好覆盖本项目全部通讯需求，避免手写心跳与重连协议 |
| npm workspaces 而非 pnpm/turbo | 三个包、单人维护，npm 自带工作区已经足够，少一层工具依赖 |
| 内存房间而非 Redis | 需求为「同时在线人数较少」，单进程内存最简单可靠；代价与升级路径见[已知限制](#已知限制) |
| Tailwind 而非组件库 | 牌桌需要大量定制视觉，原子类比覆盖第三方主题更省事，产物也只有 ~32 KB CSS |
| Vite + `vite-plugin-pwa` | 一条命令同时产出 PWA 所需的 manifest、Service Worker 与图标 |

> 没有引入 Redux/Zustand、react-router、数据库或微服务：当前规模用 `Context + useReducer`、路径解析和内存 Map 已经足够，避免过度工程化。

---

## 项目结构

```
.
├── packages/
│   ├── shared/                    # 前后端共享：类型 + 纯函数规则引擎
│   │   ├── src/
│   │   │   ├── types.ts           # Card / GameConfig / GameState / GameView / 错误码
│   │   │   ├── deck.ts            # 牌库生成、Fisher-Yates 洗牌、发牌计算、配置校验
│   │   │   ├── engine.ts          # 状态机与全部规则（纯函数）
│   │   │   ├── events.ts          # 所有 Socket.IO 消息的精确类型
│   │   │   ├── validation.ts      # 昵称 / 房间码校验
│   │   │   └── index.ts
│   │   └── test/                  # 122 个单元测试
│   │       ├── deck.test.ts
│   │       ├── engine.test.ts
│   │       └── security.test.ts   # 信息保密不变量
│   │
│   ├── server/                    # Express + Socket.IO
│   │   ├── src/
│   │   │   ├── index.ts           # 服务器装配、Socket 事件、定时器、断线处理
│   │   │   ├── room.ts            # 房间仓库、配置清洗、快照投影
│   │   │   ├── config.ts          # 环境变量
│   │   │   └── ids.ts             # CSPRNG：会话令牌 / 玩家 id / 房间码 / 洗牌随机源
│   │   └── test/                  # 77 个真实 WebSocket 集成测试
│   │       ├── helpers.ts         # 启动真实服务 + 真实客户端
│   │       ├── room.test.ts       # 房间与连接生命周期
│   │       ├── game.test.ts       # 真实联网对战
│   │       └── robustness.test.ts # 限流、输入清洗、异常负载
│   │
│   └── client/                    # React + Vite + Tailwind + PWA
│       ├── src/
│       │   ├── pages/             # 首页 / 房间 / 牌桌 / 揭牌公示 / 结算
│       │   ├── components/        # 扑克牌、手牌面板、头像、倒计时、配置面板、邀请链接
│       │   ├── state/GameContext.tsx  # 全局状态（只保存服务端广播）
│       │   └── lib/               # socket 封装、会话持久化
│       ├── public/icons/          # PWA 图标（脚本生成）
│       └── tailwind.config.js
│
├── e2e/                           # Playwright 真实浏览器端到端测试（36 个用例）
│   └── game.spec.ts
├── deploy/                        # Nginx / Caddy 反向代理示例
├── scripts/deploy.mjs             # 部署辅助：密钥生成、上线自检、systemd 单元
├── Dockerfile                     # 多阶段生产镜像
├── docker-compose.yml
├── playwright.config.ts
├── vitest.config.ts
└── .env.example
```

---

## 游戏规则

### 牌库

- 不区分花色：红桃 5 / 黑桃 5 / 方块 5 / 梅花 5 都视为「点数 5」。
- 每副牌每个启用点数 4 张，小王 1 张、大王 1 张（可分别关闭）。
- 支持 1～10 副牌，默认 2 副；默认启用全部 13 个点数与大小王 → 108 张。

### 万能牌

大小王是万能牌：声明为任何普通点数都判定为**真话**。
判定完全由服务端执行，客户端无法影响结果。

### 发牌

| 模式 | 行为 |
| --- | --- |
| 等量随机（默认） | 洗牌后尽可能平均分配。牌数不能被人数整除时，多出的牌**移出本局**，并在界面上显示张数 |
| 完全相同的手牌 | 所有玩家拿到完全一致的牌面与张数。该模式遵守牌库实体数量约束，**不会凭空复制**牌库中不存在的牌；若每人都分不到 2 张牌，界面会直接禁止开局并说明原因 |

发牌后由服务器随机决定起始出牌玩家，并生成环形玩家顺序。

### 回合（很重要）

游戏以「**回合**」为单位推进，一个回合从第一手出牌开始，到有人揭牌为止：

1. **起手玩家定下本回合的宣称点数** —— 他第一手牌宣称什么，本回合就是什么。
2. 之后**所有跟牌者只能宣称同一个点数**，不能改口。
   例如起手说「我出的是 A」，后面每个人都只能说「我出的是 A」。
3. 回合内**无人揭牌**时，出牌权按玩家顺序传递，回合继续（宣称点数不变），牌堆继续累积。
4. **有人揭牌 → 本回合立即结束**，揭牌结果决定下一回合由谁起手、由谁决定新的宣称点数：

| 揭牌结果 | 收走桌面牌堆 | 下一回合起手（并由他决定新宣称） |
| --- | --- | --- |
| 揭牌成功（出牌者说谎） | 出牌者 | **质疑者** |
| 揭牌失败（出牌者没说谎） | 质疑者 | **被质疑的出牌者** |

> 服务器强制这条规则：跟牌时提交与回合宣称不符的点数会被拒绝（错误码 `ROUND_CLAIM_MISMATCH`），
> 界面在跟牌时也只显示只读的回合宣称，不再提供点数选择器。

### 出牌

1. 轮到的玩家选择手牌中的**任意张数**（至少 1 张，**没有上限**）。
   起手时自行选择宣称点数；跟牌时宣称由回合锁定。
   界面提供「如实出第一张 / 全选 N 张 / 所有 X / 所有万能牌」等快捷选择。
2. 服务器从手牌移除这些牌，**真实牌面只留在服务端**，所有玩家看到的只有「宣称打出了 N 张 X」。
3. 多张牌必须声明为同一点数：只要其中存在一张既不是该点数、也不是万能牌的牌，整次声明即判定为说谎。

### 质疑与揭牌

每次出牌后都会开启质疑阶段，其余所有玩家可以「揭牌」或「不揭牌」。
**只要有一个人揭牌，本回合就结束**；所有人都放弃（或倒计时结束）则回合继续、轮到下一位跟牌。
**质疑窗口有明确的时间限制**（默认 8 秒，可配置 5 / 8 / 10 / 15 / 20 秒），由服务端计时：

- 出牌时服务端把 `deadline`（服务端时钟）与 `serverNow` 一起下发，客户端只负责显示
  `deadline - serverNow` 的剩余秒数，因此**设备时间不准也不会影响倒计时**。
- 倒计时归零仍未有人揭牌 → 服务端自动收口：视为无人质疑，牌进入牌堆、回合转移，无需任何玩家操作。
- 超过 `deadline` 之后才到达的揭牌请求一律被拒绝（`CHALLENGE_WINDOW_CLOSED`）。

- **第一个到达服务器的有效质疑生效**，窗口立刻锁定，后续质疑请求一律被拒绝（并发安全）。
- 有人放弃质疑只是放弃自己的机会，其他人仍可质疑；所有人都放弃时立即结束质疑阶段，无需等倒计时。
- 只公开**最近一次出牌**的真实牌面，历史牌堆内容永不公开。

| 情况 | 结果 |
| --- | --- |
| A：出牌者说谎 | 出牌者收走桌面**全部**累计牌；质疑者获得下一次出牌权 |
| B：出牌者没说谎（含万能牌） | 质疑者收走桌面**全部**累计牌；出牌者继续出牌 |
| C：无人质疑 | 牌继续保持背面朝上累计在牌堆；出牌权交给下一名玩家 |

### 获胜

- 第一个打完全部手牌的玩家获胜，**但打空手牌的瞬间绝不算赢** —— 必须等最后一次质疑阶段结束：
  - **一次把整手牌全部打出也一样**：手牌归零后对局不会立即结束，仍然照常开启质疑窗口，
    等倒计时结束或所有人放弃质疑后才判定胜负。
  - 被揭穿为说谎 → 收走牌堆，**不能获胜**，对局继续（由质疑者出牌）。
  - 无人质疑（含倒计时自然结束），或被证实没说谎 → 获胜，对局结束。
- 剩余手牌数相同时不会产生并列获胜：获胜者永远是手牌为 0 的那一位，其余名次按剩余张数升序排列。

### 状态机

```
LOBBY ──开始游戏──▶ DEALING ──▶ PLAYER_TURN（起手：定下本回合宣称）
                                   │ 出牌
                                   ▼
                             CHALLENGE_WINDOW ──无人质疑/全部放弃──▶ PLAYER_TURN（跟牌，宣称不变）
                                   │ 揭牌 —— 本回合结束
                                   ▼
                              REVEAL_RESULT ──▶ PLAYER_TURN（新回合，新起手）│ GAME_OVER
```

`TURN_TRANSITION` 是回合交接的内部过渡状态（用于播放动画）。
所有状态变化都由服务器决定并广播，客户端只负责渲染。

### 超时规则（默认值，可配置）

| 场景 | 行为 |
| --- | --- |
| 质疑倒计时结束 | 视为无人质疑：本回合继续，牌进入牌堆，轮到下一位跟牌 |
| 出牌思考超过 60 秒 | 服务端代为打出手牌中最小的一张，并按真实点数如实声明（绝不替玩家撒谎） |
| 玩家断线 | 席位保留 60 秒，界面标记「断线」；轮到他时只等 5 秒即由服务端代打，避免整桌干等 |
| 断线超过保留期 | 判定为离开：移出对局并移出房间；若轮到他则立即把回合交给下一位 |
| 房间全员断线超过 30 分钟 | 回收房间 |

---

## 快速开始（本地）

**环境要求**：Node.js ≥ 20（推荐 22）、npm ≥ 10。

```bash
# 1. 安装依赖（会自动链接三个 workspace 包）
npm install

# 2. 构建（shared → server → client）
npm run build

# 3. 启动生产模式（服务端同时托管前端静态文件）
npm start
```

打开 <http://localhost:3000> 即可。同一局域网的手机可以用 `http://<你的内网IP>:3000` 加入。

> 想和朋友在公网对战请直接看[互联网部署](#互联网部署)。
> 局域网测试时注意：`http://` 下浏览器不允许使用剪贴板 API，页面已内置 `execCommand` 兜底复制。

---

## 开发模式

```bash
npm run dev
```

- 前端 Vite 开发服务器：<http://localhost:5173>（热更新）
- 后端：<http://localhost:3000>（`tsx watch`，改动自动重启）
- Vite 已配置代理：`/socket.io` 与 `/api` 转发到 3000 端口，因此**开发与生产使用完全相同的相对路径**，不会出现「本地能连、线上连不上」。

单独启动：

```bash
npm run dev:server
npm run dev:client
```

---

## 生产构建

```bash
npm run build          # = 依次构建 shared / server / client
npm start              # 启动服务端（默认启用前端静态托管）
```

构建产物：

| 路径 | 内容 |
| --- | --- |
| `packages/shared/dist` | 共享模块（编译后的 JS + 类型声明） |
| `packages/server/dist` | 服务端 JS |
| `packages/client/dist` | 前端静态文件（含 `manifest.webmanifest`、`sw.js`、图标） |

环境变量 `SERVE_CLIENT_DIR` 指向前端构建目录即可让 Express 同时托管前端
（默认值就是 `packages/client/dist`），因此**单进程即可对外服务**，无需额外 Web 服务器。

---

## 自动化测试

三类测试互补，全部可重复执行：

```bash
npm test                  # 全部 Vitest 测试（单元 + 集成）
npm run test:unit         # 122 个：规则引擎、牌库、配置校验、信息保密、终局与质疑计时
npm run test:integration  #  77 个：真实 Socket.IO 多客户端联网 + 服务端健壮性
npm run test:e2e          #  36 个：Playwright 真实浏览器端到端（桌面 + 移动视口，需先 build）
npm run test:all          # 构建 + 全部 235 个测试
```

当前状态（本机实测）：

| 测试类型 | 数量 | 结果 |
| --- | --- | --- |
| 单元测试（shared） | 122 | ✅ 全部通过 |
| 集成测试（server，真实 WebSocket） | 77 | ✅ 全部通过 |
| 端到端（Playwright，桌面 + 移动视口） | 36 | ✅ 全部通过 |
| TypeScript 严格模式类型检查 | 3 个包 | ✅ 0 错误 |
| 生产构建 | shared / server / client | ✅ 成功 |

首次运行 E2E 需要下载浏览器（约 80 MB，仅一次）：

```bash
npx playwright install chromium
# 若 npm 全局缓存无权限，可指定项目内目录：
PLAYWRIGHT_BROWSERS_PATH=$PWD/.pw-browsers npx playwright install chromium
PLAYWRIGHT_BROWSERS_PATH=$PWD/.pw-browsers npm run test:e2e
```

### 测试覆盖的需求场景

| 编号 | 场景 | 所在测试 |
| --- | --- | --- |
| 1 / 2 | 2 人、6 人正常游戏 | `engine.test.ts`、`game.test.ts` |
| 3 / 4 | 1 副牌、多副牌 | `deck.test.ts`、`engine.test.ts` |
| 5 / 6 | 自定义点数、关闭大小王 | `deck.test.ts` |
| 7 / 8 | 小王 / 大王作为万能牌 | `engine.test.ts`、`game.test.ts` |
| 9 / 10 | 真话无人质疑、谎话无人质疑 | `engine.test.ts`、`game.test.ts` |
| 11 / 12 | 说谎被揭穿、真话被质疑 | `engine.test.ts`、`game.test.ts` |
| 13 | 多名玩家同时质疑 | `engine.test.ts`、`game.test.ts` |
| 14 / 15 / 16 | 最后一张牌：被揭穿 / 无人质疑 / 通过质疑 | `engine.test.ts`、`game.test.ts` |
| 17 / 18 | 断线重连、刷新网页 | `room.test.ts`、`game.spec.ts` |
| 19 / 20 | 非当前玩家出牌、非法出牌数量 | `engine.test.ts`、`game.test.ts` |
| 21 | 房间超过 6 人 | `room.test.ts` |
| 22 | 发牌数不能被人数整除 | `deck.test.ts`、`engine.test.ts` |
| 23 | 完全相同手牌模式 | `deck.test.ts`、`engine.test.ts` |
| 24 | 多张牌中只有一张是假的 | `engine.test.ts`、`game.test.ts` |
| 25 | 同一质疑请求重复提交 | `engine.test.ts`、`game.test.ts` |
| 26 | 牌堆清空后重新累计 | `engine.test.ts` |
| 27 | 不同质疑结果下的回合转移 | `engine.test.ts` |
| 28 | 非法游戏配置 | `deck.test.ts`、`engine.test.ts`、`room.test.ts` |
| 29 | 结束后重新开局 | `engine.test.ts`、`game.test.ts`、`game.spec.ts` |
| 30 | 无法获取他人隐藏手牌 | `security.test.ts`、`game.test.ts` |
| — | 两个独立浏览器真实对战 | `e2e/game.spec.ts`（桌面 + iPhone 视口） |

> 集成测试使用**真实的 HTTP 服务 + 真实的 Socket.IO 客户端**：每个用例都会创建房间、
> 开局、通过 WebSocket 出牌与质疑，并断言服务端权威状态，而不是直接调用游戏逻辑。

---

## 互联网部署

本项目单进程即可对外服务（Express 同时提供 API、WebSocket 与前端静态文件），
因此最省钱的方案是：**一台最低配云服务器 + Docker + Caddy/Nginx 自动 HTTPS**。

### 方案一：Docker Compose（推荐，一条命令）

```bash
# 0) 服务器上准备（Ubuntu 22.04 为例）
#    安装 Docker 后克隆代码
git clone <你的仓库地址> bluff-cards && cd bluff-cards

# 1) 生成会话密钥并写入 .env
cat > .env <<EOF
SESSION_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
CORS_ORIGIN=
EOF

# 2) 构建并启动
docker compose up -d --build

# 3) 验证
curl http://127.0.0.1:3000/healthz
```

此时服务只监听 `127.0.0.1:3000`，需要反向代理把域名接上去。

### 方案二：Caddy（自动 HTTPS，最省心）

```bash
sudo cp deploy/Caddyfile.example /etc/caddy/Caddyfile
sudo sed -i 's/bluff.example.com/你的域名/g' /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Caddy 会自动申请并续期 Let's Encrypt 证书，**WebSocket 无需额外配置**。

### 方案三：Nginx + certbot

```bash
sudo cp deploy/nginx.conf.example /etc/nginx/conf.d/bluff-cards.conf
sudo sed -i 's/bluff.example.com/你的域名/g' /etc/nginx/conf.d/bluff-cards.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d 你的域名          # 自动签发 HTTPS 证书
```

`deploy/nginx.conf.example` 里已经写好 WebSocket 升级所需的
`Upgrade` / `Connection` 头与长连接超时（`proxy_read_timeout 3600s`），
这是最常见的「HTTPS 能开、但一直掉线」问题根源。

### 域名与 DNS

1. 在域名服务商添加一条 A 记录：`bluff.example.com → 服务器公网 IP`。
2. 云服务器安全组放行 **80 / 443**（3000 端口不必对外开放）。
3. 等待 DNS 生效（`dig +short bluff.example.com`），再执行上面的证书签发。

### 防火墙

```bash
sudo ufw allow 22,80,443/tcp
sudo ufw enable
```

### 用到的端口

| 端口 | 用途 | 是否对外 |
| --- | --- | --- |
| 3000 | Express + Socket.IO（含前端静态文件） | 否（仅本机反代） |
| 80 | HTTP，用于跳转 HTTPS 与证书校验 | 是 |
| 443 | HTTPS + WSS | 是 |

---

## 环境变量

复制 `.env.example` 为 `.env` 后按需修改（全部有安全默认值，本地开发可完全不配置）。
一键生成（自动写入随机 `SESSION_SECRET`）：

```bash
npm run deploy:env
```

> 服务端启动时会自动加载项目根目录的 `.env`（无需 dotenv 依赖）。
> **真实环境变量优先**：Docker / systemd 注入的值不会被文件覆盖。
> 显式传入 env 对象的场景（单元测试）不会读取 `.env`，保证测试与运行环境隔离。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务端监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `NODE_ENV` | `development` | `production` 时输出更少调试信息 |
| `SESSION_SECRET` | `dev-only-insecure-secret` | 会话密钥，**生产环境必须替换为随机长字符串** |
| `CORS_ORIGIN` | 空（允许全部） | 允许的跨域来源，逗号分隔；同源部署留空 |
| `SERVE_CLIENT_DIR` | 空 | 设为前端构建目录时由 Express 托管前端（Docker 内为 `/app/public`） |
| `ROOM_IDLE_TTL_MS` | `1800000` | 房间无人连接多久后回收（30 分钟） |
| `DISCONNECT_GRACE_MS` | `60000` | 断线后保留席位的时间（60 秒） |
| `TURN_TIMEOUT_MS` | `60000` | 出牌思考时间上限，超时服务端代打 |
| `REVEAL_DURATION_MS` | `2600` | 揭牌结果公示时长（毫秒） |
| `MAX_ROOMS` | `300` | 服务器同时存在的房间上限（防止被刷房间撑爆内存） |
| `MAX_ROOMS_PER_IP` | `4` | 单个客户端地址同时持有的房间数上限，`0` 为不限制（只在直连方为本机反代时信任 `X-Forwarded-For`） |
| `ROOM_INACTIVE_TTL_MS` | `1800000` | 房间多久没有任何真人操作（不含系统代打）就自动关闭 |
| `SOCIAL_COOLDOWN_MS` | `600` | 表情道具 / 快捷语的最小发送间隔 |
| `RATE_LIMIT_WINDOW_MS` | `10000` | 限流窗口 |
| `RATE_LIMIT_MAX` | `80` | 单连接在窗口内允许的操作次数 |

前端可选变量（构建时注入）：

| 变量 | 说明 |
| --- | --- |
| `VITE_SERVER_URL` | 前后端**分域部署**时的后端地址（如 `https://api.example.com`）。同源部署无需设置 |
| `VITE_SERVER_URL`（开发） | Vite 代理目标，默认 `http://localhost:3000` |

---

## 服务端重启与日志

### 查看日志

```bash
docker compose logs -f --tail=200      # 实时日志
docker compose logs --since 1h         # 最近一小时
```

非 Docker 运行：

```bash
npm start > server.log 2>&1 &          # 重定向到文件
pm2 start packages/server/dist/index.js --name bluff-cards   # 或用 pm2 守护
pm2 logs bluff-cards
```

### 重启

```bash
docker compose restart                 # 重启容器
docker compose up -d --build           # 更新代码后重新部署
docker compose down && docker compose up -d
```

### 健康检查

```bash
curl https://你的域名/healthz
# {"ok":true,"rooms":3,"uptime":120,"now":1730000000000}
```

Docker 已内置 HEALTHCHECK，`docker compose ps` 可以看到 `healthy` 状态。

### ⚠️ 服务端重启与状态持久化（重要）

第一版把房间与对局状态保存在**进程内存**中，因此：

- **重启服务端会丢失所有进行中的房间**，玩家会看到「与服务器断开，正在重连…」，
  随后因席位失效被送回首页。
- 已构建的前端静态文件、图标等不受影响。
- 常驻的 Service Worker 只缓存静态资源，**不会**缓存游戏状态，所以不会出现「离线的旧牌局」。

**如何把影响降到最低**

1. 部署时使用 `docker compose up -d --build`（滚动替换容器），停机时间通常在 1～2 秒；
2. 尽量在没人对局时更新（例如深夜）；
3. 前端已在重连后自动尝试恢复席位，若房间已丢失会给出明确提示而不是白屏。

**如果要做到重启不丢局**（后续可选升级）

1. 把 `RoomStore` 换成 Redis / SQLite 持久化实现（`packages/server/src/room.ts` 已经是唯一的状态入口，替换成本可控）；
2. 用 Socket.IO 的 Redis Adapter 支持多实例与房间广播；
3. 此时才能水平扩容多副本 —— **在此之前请不要把副本数调到 2 以上**，否则同一房间的玩家可能连到不同进程。

---

## 安全与防作弊说明

| 项目 | 做法 |
| --- | --- |
| 手牌保密 | 每个客户端只收到自己的手牌；其他玩家只有「张数」；`buildView()` 是唯一出口，服务端内部状态（`room.game.hands`）从不下发 |
| 牌堆保密 | 只下发累计数量；未揭牌的牌面不出现在任何消息里（有专门的不变量测试） |
| 出牌校验 | 是否轮到该玩家、张数是否超限、牌是否真在其手牌中、点数是否已启用 —— 全部服务端校验 |
| 质疑校验 | 不能质疑自己、不能重复质疑、过期质疑被拒绝、非窗口期一律拒绝 |
| 并发质疑 | `applyChallenge` 同步原子执行，第一个成功者锁定窗口，其余收到 `ALREADY_CHALLENGED`；一轮出牌只可能结算一次 |
| 重复提交 | 出牌带 `requestId` 幂等键，重复请求被拒绝；质疑/放弃在阶段或成员校验处被拒绝 |
| 权限校验 | 改配置 / 开始游戏 / 踢人 / 关房间 / 重开一局都要求房主身份 |
| 会话令牌 | 32 字节 CSPRNG（`crypto.randomBytes`），恒定时间比较；玩家 id 使用 UUID v4 |
| 房间码 | 32 字符表（去掉易混淆字符）× 6 位 ≈ 10.7 亿组合，使用 `crypto.randomInt` 生成，难以枚举 |
| 洗牌随机源 | 使用 `crypto.randomBytes` 派生的 CSPRNG，而不是 `Math.random`，客户端无法预测牌序 |
| 输入清洗 | 配置项经 `sanitizeConfig` 白名单过滤 + 范围收敛；昵称剔除控制字符；消息体大小限制 1 MB |
| 频率限制 | 单连接在时间窗口内的操作次数上限，超出返回 `RATE_LIMITED` |
| 错误处理 | 所有 socket 处理器包在统一 try/catch 中，异常记录完整堆栈并回执客户端，**绝不静默吞掉** |

> 刷新页面不会重复占用席位：同一会话令牌只允许一个活跃连接，新连接会顶掉旧连接，
> 房间人数不会因为刷新而虚增（有对应测试）。

---

## 已知限制

1. **状态在内存中**：服务端重启会丢失进行中的房间（见上一节，含升级路径）。
2. **单进程部署**：不要横向扩容多副本，否则同一房间的玩家可能落在不同进程。
3. **没有账号系统**：纯匿名，靠会话令牌识别身份；清理浏览器数据即失去席位。
4. **没有 AI 玩家**：人数不足时需要真人补位。
5. **没有旁观者模式**：对局开始后新玩家无法加入。
6. **聊天功能未实现**：只保证规则相关的沟通（公开声明、质疑结果）。
7. **「完全相同手牌」模式的取舍**：为保证不凭空造牌，每人手牌数按 `牌库总数 ÷ 人数` 计算，剩余牌移出本局；若每人不足 2 张会禁止开局并说明原因。
8. **超时自动出牌会说真话**：这是刻意选择，避免系统替玩家冒险撒谎。
   自动出牌只打 1 张（手牌中最小的一张），不会替玩家一次梭哈。
9. **房间码碰撞**：极端情况下会重新生成，最多尝试 50 次。
10. **回合依赖揭牌推进**：一个回合只有在有人揭牌时才结束，也只有回合结束才会收牌 / 改变手牌。
    如果长时间没人揭牌，对局会一直循环下去（这是规则的必然结果，不是缺陷）。
    实测：2~3 人局在「每 1~3 手揭牌一次」的节奏下约 30~110 步即可分出胜负。
11. **揭牌公示时长可配置**：`REVEAL_DURATION_MS`（默认 2600ms），自动化测试会调小以加快对局。
12. **E2E 测试需要单独下载浏览器**，CI 环境需先执行 `npx playwright install --with-deps chromium`。

---

## 需要你手动完成的步骤

以下事情必须在你的环境/账号下完成，代码里已经准备好对应配置：

| # | 事项 | 具体操作 |
| --- | --- | --- |
| 1 | **购买服务器** | 任意 1 核 1G 的云服务器即可（本项目内存占用约 80 MB）。阿里云/腾讯云轻量、Vultr、Hetzner、Oracle 免费层都可以 |
| 2 | **注册/解析域名** | 添加 A 记录指向服务器公网 IP（没有域名也可以用 IP + 80 端口访问，但没有 HTTPS，手机上部分功能如剪贴板受限） |
| 3 | **配置安全组/防火墙** | 放行 80、443（以及 22） |
| 4 | **申请 HTTPS 证书** | 用 `certbot --nginx` 或直接用 Caddy 自动签发，配置模板见 `deploy/` |
| 5 | **设置 `SESSION_SECRET`** | 生成随机串写入 `.env`（命令见部署章节） |
| 6 | **执行部署** | 在服务器上 `docker compose up -d --build`（或按非 Docker 方式 `npm ci && npm run build && npm start`） |
| 7 | **验证链路** | 手机用 4G/5G 打开 `https://你的域名`，与电脑开一局，确认能出牌、能质疑、能收牌 |
| 8 | 可选：iOS 打包 | 若日后需要独立 App，可用 Capacitor 复用现有前端（第一阶段无需做） |
| 9 | 可选：Windows/macOS 桌面端 | 可用 Tauri 封装同一个前端（第一阶段无需做） |

> 我无法代为完成服务器购买、域名注册与证书签发 —— 这些都必须在你自己的账号下操作。
> 除此之外的功能开发、构建、测试、Docker 配置与反向代理模板均已完成并经过实际执行验证。

---

## 常见问题

**Q：手机和电脑能一起玩吗？**
能。只要都能访问同一个地址即可，桌面端与移动端界面是同一套代码的不同响应式布局。

**Q：为什么我看不到别人的牌？**
这是设计如此，也在服务端强制：其他人的真实手牌根本不会发送到你的浏览器。

**Q：有人掉线了怎么办？**
席位保留 60 秒（界面显示「断线」）。期间轮到他时，服务端只等 5 秒就会替他打出一张真牌，
避免整桌干等；60 秒内回来则无缝恢复原手牌。

**Q：能不能中途加入？**
对局进行中房间会拒绝新玩家加入（`ROOM_IN_PROGRESS`），避免破坏牌数与顺序。

**Q：如何确认服务器活着？**
`GET /healthz` 返回 `{"ok":true,"rooms":N,"uptime":秒}`。

---

## 许可

MIT
