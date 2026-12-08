# Polaris 七圣召唤（Genius Invokation TCG）研发日志

## 阶段一至阶段三总体概览

本项目在 `feat/gitcg` 分支上将《原神》七圣召唤（锁定目标游戏版本 **v7.1.0**）作为独立游戏服务模块 `games/polaris-gitcg/` 接入 Polaris Playground 游戏平台。

### 1. 架构与许可证边界（方案一）

- **独立服务进程**：`games/polaris-gitcg/` 独立构建、独立启动（默认 `127.0.0.1:3005`，前缀 `/gitcg`）、独立运行测试。
- **AGPL-3.0 隔离边界**：
  - `games/polaris-gitcg/` 复用了上游 Piovium `@gi-tcg/core@0.21.0`、`@gi-tcg/data@0.21.0`、`@gi-tcg/assets-manager@0.21.0`、`@gi-tcg/typings@0.21.0`（均遵循 AGPL-3.0），因此 `games/polaris-gitcg/` 模块整体采用 `AGPL-3.0-or-later`（详见 `../LICENSE` 与 `../THIRD_PARTY_LICENSES.md`）。
  - 主游戏大厅（`lobby/`）与平台内其余 MIT 游戏模块（`games/bluff-cards/`、`games/polaris-tables/`、`games/polaris-splendor/`）保持原有架构与 MIT 许可不变，未修改 `lobby/server.mjs` 或已有游戏逻辑，也不直接导入 `@gi-tcg/*` 或 `polaris-gitcg` 内部代码。
  - 平台集成仅通过 `lobby/games.json` 注册健康检查（`GET /healthz`）、房间查询（`GET /api/room/:code`）、`/gitcg/*` URL 跳转、封面图 `lobby/public/covers/gitcg.svg` 及 `lobby/deploy/Caddyfile` 反向代理完成。

---

## 阶段四：全量卡牌审计、资源系统、构筑器、正式对局与 Alpha 端到端验证

### 1. 全量卡牌数据审计（零重复归类）

- 角色牌总计 `155` 张：**147** 张标准可获取（`shareId !== null`）+ **8** 张不可直接编入标准牌组的形态/BOSS 角色（`#1212 芙宁娜` 局内始基力切换形态、`#6301 焚尽的炽炎魔女`、`#6601–6604 若陀龙王` 四元素形态、`#6605 丝柯克`、`#6606 杜林`）。
- 行动牌总计 `597` 张（`195` 事件 + `281` 装备 + `121` 支援）：**482** 张标准可获取（`125` 事件 + `269` 装备 + `88` 支援）+ **115** 张局内不可直接构筑衍生行动牌（`70` 事件 + `12` 装备 + `33` 支援）。
- 非行动牌衍生实体总计 `566` 个：`260` 角色状态 + `199` 阵营状态 + `107` 召唤物；全部实体共 `1163` 个，角色与实体 ID 零交集，无任何重复 ID。
- 官方 `share_id.json` 覆盖全部 `629` 张标准卡牌（`147 + 482`），中文本地化及 `149` 条官方关键词 `100%` 覆盖。详表与六维度覆盖率划分见 [CARD_AUDIT_REPORT.md](./CARD_AUDIT_REPORT.md)。

### 2. 第三阶段遗留复核与安全加固

- **随机种子安全性升级（`packages/server/src/rng.ts`）**：联机对局主种子升级为 `node:crypto` 生成的 256-bit CSPRNG 十六进制串（`generateMatchSeedHex()`）；初始洗牌采用 SHA-256 CTR + 拒绝采样的无偏确定性 Fisher-Yates 算法，规避上游 `Math.random()`；通过 `deriveEngineSeed()` 安全派生 `[1, 2147483646]` 避开上游 `minstd` 0 不动点。
- **手动选骰与客户端输入防崩溃拦截（`packages/server/src/engineAdapter.ts`）**：新增 `satisfiesRequiredCost()` 及元素调和骰子规则校验，拦截无效/数量不足的手动骰子或将万能/同元素骰用于调和，防止异常输入触发核心引擎内部 `GiTcgIoError`。
- **令牌比对与房间自动回收（`packages/server/src/index.ts` & `config.ts`）**：`sessionToken` SHA-256 哈希采用 `crypto.timingSafeEqual` 校验；`gcIntervalMs` 支持配置并在测试中实测验证空闲房间超时自动 GC 与资源释放。
- **隐藏信息全链路隔离**：扩展覆盖 `getVisibleState`、`eventsFor`、`getLegalActions`、HTTP `/api/room/:code`、Socket.IO `game:state` 及 `room:reconnect`。

### 3. 本地自托管美术资源与离线音效系统

- 生成并自托管 37 个 Polaris 原创矢量 SVG 文件（`packages/client/public/assets/`：桌面背景、卡背、9 元素图标、8 八面元素骰、6 武器图标、12 通用徽章图标），配合 `soundEngine.ts` Web Audio 离线程序合成 15 类音效。
- 不捆绑未获授权的米哈游官方图像，同时在 `packages/shared/src/assets.ts` 与 `packages/client/src/assets/assetLoader.ts` 中实现按稳定 ID 的本地目录热导入、懒加载缓存、损坏链接自动回退及 13 类覆盖率统计（详见 [ASSETS_LICENSE.md](./ASSETS_LICENSE.md)）。

### 4. 卡牌图鉴、可视化构筑器、官方分享码与正式牌桌 UI

- **官方分享码编解码（`packages/server/src/shareCode.ts`）**：完整复现原神七圣召唤 `v7.1.0` 官方 51 字节 Base64 + 掩码字节 + 交织 12-bit 打包 + 屏蔽词避让算法，并与服务端 `validateDeck` 绑定校验。
- **前端核心视图**：
  - `CardEncyclopedia.tsx`：标准 147 角色 / 482 行动牌 / 衍生实体浏览、中英文搜索、元素/费用/武器/阵营/子标签筛选、分页懒加载与共享 `CardDetailModal`（含技能数值、关联召唤物/状态/天赋及关键词释义）。
  - `DeckBuilder.tsx`：新建/编辑/复制/重命名/删除、`localStorage` 持久化、预设导入、实时拷贝上限/秘传/祝圣/天赋/共鸣检查 + 服务端确认 + 官方分享码导入导出。
  - `BattleBoard.tsx`：正式双人对战牌桌（双方角色/血量/充能/附着/装备/状态、支援区、召唤区、敌方卡背隐藏手牌、8 骰托盘及推荐骰/手动选骰、手牌悬停放大/目标选择指引/元素调和、技能伤害与元素反应预览、服务端事件驱动的漂浮伤治数字与反应横幅、动画速度 `标准/快速/跳过`、音效开关、结算日志抽屉、全 5 种 RPC 提示处理、认输与胜负弹窗）。
- **E2E 真实缺陷修复记录**：在 Playwright 联机对局实测中发现客户端 `REACTION_NAMES` 映射使用了 `1..11` 而非上游 `PbReactionType` 实际枚举值（`101..117` 及 `3001..3003`），导致技能预览标签与反应横幅未命中，且连续级联事件超过 8 条会触发静默剪裁；已立即修正枚举映射并将断线批量阈值提升至 `25`。

---

## 阶段四验证结果记录

- **构建、类型校验与数据审计（`games/polaris-gitcg`）**：
  - `npm run build` / `npm run typecheck` / `npm run audit:cards` 全部通过（0 错误；3 套内置牌组通过合法性校验与官方分享码双向编解码验证）。
- **Vitest 自动化测试（`npm test`）**：**11 个测试文件、37 条用例全部通过（0 失败）**
  - 第三阶段保留（5 文件 / 22 条）：`deckAndCatalog.test.ts` (3)、`reactions.test.ts` (12)、`engineAdapter.test.ts` (5)、`hiddenInfo.test.ts` (1)、`server.test.ts` (1)
  - 第四阶段新增（6 文件 / 15 条）：
    - `cardAudit.test.ts` (3)：全量数据无重复核验、`toPublicCatalog` 完整性、七元素 14 名代表角色与多类行动牌抽样开局
    - `shareCode.test.ts` (2)：内置预设与含天赋/祝圣/秘传自定义牌组官方分享码编解码双向验证及篡改拦截
    - `deckBuilder.test.ts` (2)：10+ 项构筑非法条件拦截 + HTTP `/api/catalog`、`/api/deck/*` 与自定义牌组建房验证
    - `assets.test.ts` (2)：稳定 ID 资源映射、损坏自动回退、自定义导入合并与 13 类覆盖率统计
    - `specialInteractions.test.ts` (3)：手动选骰与非法骰子拦截、`selectCard` 挑选交互（千织 E 技能 + 秘传「沙中遗事」）、定向食物目标选择与秘传整局限 1 次验证
    - `securityAndHiddenInfo.test.ts` (3)：256-bit 种子与 SHA-256 洗牌、全链路隐藏信息隔离、错误 token 拒绝、事件 `seq` 单调性、5 房间并发及空闲超时 GC 回收
- **Playwright 真实浏览器端到端测试（`npm run test:e2e`）**：**通过（12.9s，外部互联网请求数 = `0`）**
  - 通过本地 Node HTTP + WebSocket `upgrade` 反向代理（复刻 `lobby/deploy/Caddyfile` 路由）串联 Polaris 大厅与七圣召唤服务；
  - 两个独立 Chromium 上下文完成全套 Alpha 玩家动线并采集 8 张实机截图（`docs/screenshots/01_polaris_lobby.png` – `08_match_result.png`），含元素反应 `元素反应 · 融化` 实时动画结算、玩家二页面刷新自动断线重连恢复及终局胜负返回大厅。
- **已有平台回归验证（`games/polaris-tables`）**：
  - `npm run build` 通过；`npm run test:unit`（3 文件 / 53 用例）通过；`npm run test:integration`（2 文件 / 16 用例）通过。

---

## 已知缺陷、尚未完成事项与阶段五建议

### 已知缺陷
1. 本机测试环境未安装 `caddy` 二进制，因此 Caddy 反向代理行为在端到端测试中通过等价的本地 Node HTTP + WebSocket `upgrade` 反向代理验证，`lobby/deploy/Caddyfile` 真实 `caddy` 进程验证需在目标服务器执行。
2. 8 张默认占位封面以外，147 张角色原画与 482 张行动牌插画未自带商用版权图片，需要用户通过「素材资源 -> 导入本地素材文件夹」自行加载本地合规图片包，或继续使用分层原创矢量占位 UI。
3. Playwright 当前覆盖 1366×860 桌面端完整双人对局与基础反应链路；部分窄屏（如 360px 手机端）牌桌折叠交互与极复杂单卡连携尚未做全量浏览器覆盖。

### 尚未完成事项
- 未对全量 629 张标准卡牌编写逐卡独立行为单测（目前为全量目录校验 + 全 11 种基础元素反应 + 特殊交互与 7 元素抽样开局）。
- 未做账号云端牌组同步（当前保存在浏览器 `localStorage` 并经服务端 `validateDeck` 二次验证）。
- 未合并 `main` 分支或部署至生产服务器。

### 阶段五建议
1. **视觉与动效精修**：接入更多专属召唤物/状态 SVG 纹章、手牌出牌飞入动画、骰子 3D/物理翻滚反馈，并支持窄屏移动端专属牌桌折叠布局。
2. **玩家体验增强**：增加牌组导入分享码历史记录、对局回放播放器（基于服务端 `MatchReplayRecord`）、房间观战席位及内置 AI 练习对手（直接复用无头 `GitcgMatchSession`）。
3. **长尾卡牌专项验证**：围绕热门流派（如妮露绽放、流浪者扩散、高频率元素转换、双场地/特技卡）补充专项回归用例并准备团队试玩部署。

---

## 阶段五开发与 Beta 内测准备记录（Alpha → Beta RC）

### 1. 官方资源授权边界与本地素材自动化流程
- 实测 `@gi-tcg/assets-manager@0.21.0`、`piovium/genius-invokation`、`piovium/deck-vision` 与 `https://static-data.piovium.org/api/v5`（`/data/v7.1.0/CHS/{characters,entities}`、`155` 角色 / `1,347` 实体、`/image/raw/{cardFace|icon|skillIcon|buffIcon}` 与 `?thumbnail=true`）。
- 明确 HoYoverse 原画版权边界，严禁任何外部版权图片进入 Git 仓库；新增 `scripts/asset-pack.mjs` 支持 `template` / `import`（魔数+SHA-256 去重+`sips` 生成缩略图）/ 显式个人非商业 `sync --ack-personal-noncommercial` / 离线 `verify`，并在服务端实现 `assets-pack/` 自动挂载、14 类覆盖统计及列表缩略图/详情原图分层加载。

### 2. UI 精修、程序化动效、音效与移动端适配
- 新增 `BattleEffectsOverlay.tsx`（方向 SVG 攻击光弧、全 11 种元素反应 SVG 徽章、护盾生成/破碎反馈），升级 `soundEngine.ts`（0–100% 持久化音量滑块）与 `useEventAnimations.ts`（新增 `reduced` 减弱模式）。
- 升级 `DeckBuilder.tsx`（共鸣标签提示、0–4+ 骰费分布柱状图、「仅看当前阵容可用」开关、一键复制分享码）及 `BattleBoard.tsx`（活跃角色强光环、护盾统计徽章、桌面端叠加扇形手牌、390px 移动端横排 3 角色零溢出适配）、`App.tsx`（`v7.1.0 Beta` 标识、`/api/legal` 合规弹窗、服务端重启 `ROOM_NOT_FOUND` 友好恢复提示）。

### 3. 全量规则、1,050 局自博弈与真实 Caddy 隔离验证
- 在 1,050 局随机全牌池无头自博弈压测（6 进程并发）中捕获并修复 `engineAdapter.ts` 中 `elementalTuning` 未读取 `allowTuningAnyDice` 与 `targetDice` 逐行动字段的边界问题，修复后达成 **1,050 局 0 错误、0 超时**（详见 [SELF_PLAY_REPORT.md](./SELF_PLAY_REPORT.md)）。
- 完成 14 个 Vitest 文件 / 46 条测试全通过（含 629/629 全卡审计、绽放/快切/上限/击杀与原始 `@gi-tcg/core Game` 差分比对）。
- 安装 Playwright WebKit，通过桌面/宽屏/手机端 Chromium + WebKit 共 4 套端阵及自然全击倒胜利 E2E（含 1.8MB 录像与 10 张截图）。
- 实测便携版 Caddy v2.11.9 反向代理 `/gitcg-beta/*` -> `PORT=3015` 与 20 并发房间压测，完整整理 [BETA_TEST_REPORT.md](./BETA_TEST_REPORT.md) 与 [PERF_AND_HOSTING_REPORT.md](./PERF_AND_HOSTING_REPORT.md)。
