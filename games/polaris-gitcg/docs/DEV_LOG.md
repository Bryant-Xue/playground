# Polaris 七圣召唤（Genius Invokation TCG）研发日志

## 阶段一至阶段三总体概览

本项目在 `feat/gitcg` 分支上将《原神》七圣召唤（锁定目标游戏版本 **v7.1.0**）作为独立游戏服务模块 `games/polaris-gitcg/` 接入 Polaris Playground 游戏平台。

### 1. 架构与许可证边界（方案一）

- **独立服务进程**：`games/polaris-gitcg/` 独立构建、独立启动（默认 `127.0.0.1:3005`，前缀 `/gitcg`）、独立运行测试。
- **AGPL-3.0 隔离边界**：
  - `games/polaris-gitcg/` 复用了上游 Piovium `@gi-tcg/core@0.21.0`、`@gi-tcg/data@0.21.0`、`@gi-tcg/assets-manager@0.21.0`、`@gi-tcg/typings@0.21.0`（均遵循 AGPL-3.0），因此 `games/polaris-gitcg/` 模块整体采用 `AGPL-3.0-or-later`（详见 `../LICENSE` 与 `../THIRD_PARTY_LICENSES.md`）。
  - 主游戏大厅（`lobby/`）与平台内其余 MIT 游戏模块（`games/bluff-cards/`、`games/polaris-tables/`、`games/polaris-splendor/`）保持原有架构与 MIT 许可不变，未修改 `lobby/server.mjs` 或已有游戏逻辑，也不直接导入 `@gi-tcg/*` 或 `polaris-gitcg` 内部代码。
  - 平台集成仅通过 `lobby/games.json` 注册健康检查（`GET /healthz`）、房间查询（`GET /api/room/:code`）、`/gitcg/*` URL 跳转、封面图 `lobby/public/covers/gitcg.svg` 及 `lobby/deploy/Caddyfile` 反向代理完成。

### 2. 锁定版本与卡牌数据基线（v7.1.0）

通过 `npm run audit:cards` 对 `@gi-tcg/data@0.21.0`（v7.1.0）完成静态数据库与标准对战可用性校验：

- 可执行角色牌：`155` 张（标准可获取角色牌 `147` 张，无重复 ID，无缺失中文名）
- 可执行行动牌：`597` 张（事件牌 `195` + 装备牌 `281` + 支援牌 `121`；标准可获取行动牌 `482` 张，无缺失中文名）
- 衍生实体：`566` 个
- 实体总计：`1163` 个（无重复 ID）
- 内置预设牌组（3 套）：`melt-starter`、`superconduct-starter`、`bloom-starter`，均通过标准规则与 v7.1.0 合法性校验。

### 3. Node 22 兼容性构建方案

上游 `@gi-tcg/core@0.21.0` 使用了 Explicit Resource Management（`using` 语法），当前宿主环境 Node `v22.23.5` 尚未原生支持该语法。通过：

- `scripts/build-vendor.mjs`：使用 `esbuild --target=node22` 将 `@gi-tcg/core` / `@gi-tcg/data` / `@gi-tcg/assets-manager` / `better-dice-engine` 降级打包至 `packages/server/vendor/vendor-gitcg.mjs`（Vitest 测试与服务端开发态/构建态共用同一降级入口 `packages/server/src/vendor.ts`）。
- `scripts/build-server.mjs`：使用 `esbuild --target=node22` 生成生产可独立运行的单文件 `packages/server/dist/index.js`。

### 4. 关键安全与稳定性设计

- **严格白名单隐藏信息隔离（`packages/server/src/sanitizer.ts`）**：
  - 针对上游 `exposeEntity` 在暗牌上可能残留 `hasUsagePerRound` / `equipment` 字段的问题，不采用“黑名单删字段”，而是按患者视角进行严格白名单序列化：对手手牌仅返回 `{ kind: 'hidden', slotIndex }`、双方牌库仅返回 `pileCount`、对手未公开骰子返回 `dice: null` 与 `diceCount`。
  - 所有事件日志（`mutation`）与待决策提示（`pendingPrompt`）同样经过视角白名单裁剪。
- **确定性随机数与服务端权威种子（`packages/server/src/rng.ts` & `engineAdapter.ts`）**：
  - 联机对局使用 `crypto.randomBytes(4)` 生成服务端安全初始种子。
  - 针对上游 `initPlayerState` 默认使用 `Math.random()` 洗牌的问题，在服务端通过基于种子的 `deterministicShuffle` 完成洗牌并传入 `noShuffle: true` 与 `randomSeed`。
- **并发、防重放与生命周期安全（`packages/server/src/engineAdapter.ts` & `index.ts`）**：
  - 所有请求校验 `promptId`、`stateVersion` 与操作合法性；非法行动与过期提示直接拒绝且不改变状态；相同 `requestId` 幂等返回当前版本状态。
  - 修复了 `notifyAll()` 迭代期间 waiter 重注册被 `.clear()` 清除的问题、Socket.IO 无 payload 事件（`room:start`、`game:surrender`）在 `guarded()` 中误将 ack 当作 payload 的问题、`httpServer.closeAllConnections?.()` 优雅关停问题，以及投降（`surrender`）后暴露 `phase: 'gameEnd'` 与 `winner` 及 `onIoError` 过滤正常终止信号的问题。

### 5. 美术与音频素材架构

当前阶段客户端采用自制 SVG 卡面组件（`packages/client/src/components/CardPlaceholder.tsx`）、元素图标与桌面 UI 完成可交互对局验证；通过 `@gitcg/shared` 中的 `assets.ts` 建立稳定 ID 映射表，支持后续阶段在不改动规则引擎的前提下批量替换为正式立绘、卡面、卡背与音效素材。

---

## 阶段三验证结果记录

### `games/polaris-gitcg` 全量验证

- `npm run build`：通过（`build:vendor`、`@gitcg/shared`、`@gitcg/server` 生成 `dist/index.js`、`@gitcg/client` Vite 构建耗时 477ms）
- `npm run typecheck`：通过（`@gitcg/client`、`@gitcg/server`、`@gitcg/shared` 零报错）
- `npm run audit:cards`：通过（155 角色、597 行动牌、566 衍生实体、1163 总实体、3 套预设牌组全通过）
- `npm test`（Vitest 全量测试）：**5 个测试文件、22 条用例全部通过（0 失败）**
  - `packages/server/test/deckAndCatalog.test.ts`（3 条）：目录完整性、牌组规则校验、非法牌组拦截
  - `packages/server/test/reactions.test.ts`（12 条）：覆盖全部 11 种基础元素反应（蒸发、融化、超载、感电、超导、冻结、扩散、结晶、燃烧、绽放、原激化）及召唤物奥兹/冰莲护盾减伤回合结束叠加结算
  - `packages/server/test/engineAdapter.test.ts`（5 条）：双人完整打到胜负终局、确定性回放一致性、非法/过期/重复请求防重放、多对局并发隔离、`destroy()` 资源回收
  - `packages/server/test/hiddenInfo.test.ts`（1 条）：公开状态一致但隐藏手牌/牌库/骰子不同的双对局白名单零泄漏验证
  - `packages/server/test/server.test.ts`（1 条）：HTTP 健康检查、建房/加房/准备/开局、`requestId` 幂等、过期 `promptId` 拒绝、断线重连恢复与投降胜负广播

### 现有平台回归与冒烟验证

- `games/polaris-tables`：
  - `npm run build`：通过
  - `npm run test:unit`：3 个文件、53 条用例全部通过
  - `npm run test:integration`：2 个文件、16 条用例全部通过
- 生产构建冒烟测试（干净启动与退出 `SIGTERM`）：
  - `packages/server/dist/index.js`（`PORT=14305 PATH_PREFIX=/gitcg`）：`GET /healthz` 返回 `200`（`{ ok: true, game: 'gitcg', version: 'v7.1.0' }`）；`GET /gitcg/` 返回 `200` 且包含 `七圣召唤`
  - `lobby/server.mjs`（`PORT=14310`）：`GET /lobby-api/healthz` 返回 `200`；`GET /lobby-api/games` 返回 `200` 且 `games` 列表中包含 `'gitcg'`

---

## 阶段三已知限制与阶段四计划

### 已知限制
1. 视觉美术与音频目前为 SVG 占位与基础提示，尚未接入高完成度角色立绘、牌面纹理、出牌动画特效与 Web Audio 合成音效。
2. 客户端牌组选择目前支持内置 3 套预设牌组快速开局；完整的交互式 3 角色 + 30 行动牌组牌器及分享码导入/导出界面尚未构建。
3. 未执行实际服务器生产部署，需待朋友团队共同审核与后续视觉完善后再配置 systemd/Caddy 上线。

### 阶段四计划
1. 完善视觉表现：基于 `@gitcg/shared` 的 `assets.ts` 批量接入高完成度牌面美术、元素反应动画特效、召唤区/支援区动态反馈与音效系统。
2. 补齐自定义牌组构筑器（选角色 + 选行动牌 + 原版牌组分享码编解码 + 本地持久化）。
3. 补充更多特定卡牌交互与边界场景测试（秘传牌每局一次、武器/圣遗物触发优先级、特定召唤物上限与覆盖顺序等），并完成联机桌面端与移动端响应式交互打磨。
