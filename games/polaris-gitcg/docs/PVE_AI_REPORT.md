# Polaris 七圣召唤 PvE 闯关与 DeepSeek 混合 AI 实现报告

> 分支：`feat/gitcg-pve`（基于 `feat/gitcg` `950c2d1` 创建）  
> 游戏规则版本：原神七圣召唤 `v7.1.0`（锁定 `@gi-tcg/core@0.21.0` + `@gi-tcg/data@0.21.0`）

---

## 1. DeepSeek API 模型与参数核实结论

根据 DeepSeek 官方文档（`https://api-docs.deepseek.com`）：

- **模型名称与用途**：
  - `deepseek-flash`（`DeepSeek-V4.1-Flash-1017`）：默认常规/高速关卡模型，适合低延迟、低成本行动选择；
  - `deepseek-v4-pro`（`DeepSeek-V4.Pro-0813`）：高难度冠军试炼关卡（第 3 章）及「冠军试炼」难度模型。
- **JSON Output**：
  - 使用 OpenAI 兼容接口 `POST /chat/completions`，传入 `response_format: { type: "json_object" }`，并在系统提示词明确要求仅输出 `{"actionId": <int>, "reason": "<简短中文理由>"}`。
- **思考模式控制**：
  - DeepSeek V4 接口默认启用思考模式；关闭思考模式时服务端显式传递 `thinking: { type: "disabled" }`（`temperature: 0.2`）；
  - 高难关卡启用思考模式时传递 `thinking: { type: "enabled" }` 与 `reasoning_effort`，并省略 `temperature` 参数且自动扩充 `max_tokens`（至少 `1024`）避免思维链挤占正文 JSON。
- **可配置价目表（USD / 1M tokens，非高峰基准，支持 `DEEPSEEK_PRICING_JSON` 覆盖）**：
  - `deepseek-flash`：Cache Hit `$0.003` / Cache Miss `$0.15` / Output `$0.60`
  - `deepseek-v4-pro`：Cache Hit `$0.022` / Cache Miss `$0.66` / Output `$1.98`

---

## 2. 混合决策系统与安全架构

- **可替换控制器抽象**（[controllers.ts](file:///Users/tony.li/Antigravity%20workspace/playground/games/polaris-gitcg/packages/server/src/ai/controllers.ts)）：
  - `HumanController`：玩家浏览器输入控制器；
  - `LocalBotController`：本地启发式规则机器人（快速短路 + 局势打分）；
  - `DeepSeekBotController`：DeepSeek 大模型 + 本地快速决策 + 故障无条件回退，通过 `LlmDecisionProvider` 与具体 API 服务商解耦。
- **确定性快速短路 & 本地启发式兜底**（[localHeuristic.ts](file:///Users/tony.li/Antigravity%20workspace/playground/games/polaris-gitcg/packages/server/src/ai/localHeuristic.ts)、[diceOptimizer.ts](file:///Users/tony.li/Antigravity%20workspace/playground/games/polaris-gitcg/packages/server/src/ai/diceOptimizer.ts)）：
  - 仅 1 个合法候选、无需重投或仅能结束回合时，零 API 调用毫秒级完成；
  - 发生请求超时（默认 `8000ms`，总决策预算 `12000ms`）、429 限流、402 余额不足、网络故障、空响应、畸形 JSON、越界 `actionId` 或触发预算/并发保护时，无感切换 `LocalBotController`；
  - `stateVersion` 或 `promptId` 在异步等待期间变化时，丢弃过期 AI 响应；玩家退出、重开、断线超时或对局结束时立即通过 `AbortSignal` 取消在途 HTTP 请求。
- **严格隐私隔离与受约束执行**（[contextBuilder.ts](file:///Users/tony.li/Antigravity%20workspace/playground/games/polaris-gitcg/packages/server/src/ai/contextBuilder.ts)）：
  - `AIContextBuilder` 仅消费经 `sanitizer.ts` 裁剪后的 `PlayerVisibleState`、AI 视角脱敏事件（最近 10 条）与按 ID 动态查出的当前卡牌效果，严禁下发玩家隐藏手牌、洗牌序列、种子、Token 或全量 629 卡库；
  - 大模型只能选择候选编号 `actionId`（`0..N-1`），真实参数由本地 `optimizeActionUsedDice` 预先检验并交由 `GitcgMatchSession.submitAction` 执行。

---

## 3. 3 章 12 关 PvE 闯关与自由练习配置

全部 12 关牌组均已通过服务端 `validateDeck`（`v7.1.0` 3 角色 + 30 张标准行动牌）校验（[pveStages.ts](file:///Users/tony.li/Antigravity%20workspace/playground/games/polaris-gitcg/packages/server/src/ai/pveStages.ts)）：

| 章节 | 关卡 | 对手阵容 | 难度 / 性格 | 模型档 / 思考 |
| :--- | :--- | :--- | :--- | :--- |
| 第一章：元素试炼 | `ch1-1` 炽冰融解入门 | 迪卢克 / 凯亚 / 安柏 | 见习 / 元素反应 | `flash` / 关 |
| 第一章：元素试炼 | `ch1-2` 水火蒸发连携 | 香菱 / 行秋 / 班尼特 | 见习 / 进攻速攻 | `flash` / 关 |
| 第一章：元素试炼 | `ch1-3` 雷火超载轰鸣 | 菲谢尔 / 宵宫 / 雷电将军 | 常规 / 进攻速攻 | `flash` / 关 |
| 第一章：元素试炼 | `ch1-4` 永冻破阵之章 | 甘雨 / 神里绫华 / 莫娜 | 常规 / 控场运营 | `flash` / 关 |
| 第二章：战术试炼 | `ch2-1` 诸神召唤矩阵 | 菲谢尔 / 香菱 / 珊瑚宫心海 | 常规 / 召唤体系 | `flash` / 关 |
| 第二章：战术试炼 | `ch2-2` 磐岩壁垒长盘 | 钟离 / 诺艾尔 / 珊瑚宫心海 | 高阶 / 护盾续航 | `flash` / 关 |
| 第二章：战术试炼 | `ch2-3` 风起速切风暴 | 枫原万叶 / 琴 / 莫娜 | 高阶 / 速切节奏 | `flash` / 关 |
| 第二章：战术试炼 | `ch2-4` 草雷激化蔓延 | 纳西妲 / 八重神子 / 菲谢尔 | 高阶 / 元素反应 | `flash` / 关 |
| 第三章：冠军之路 | `ch3-1` 丰穰绽放交响 | 妮露 / 纳西妲 / 珊瑚宫心海 | 高阶 / 召唤体系 | `pro` / 开 |
| 第三章：冠军之路 | `ch3-2` 神子雷九速充 | 雷电将军 / 八重神子 / 莫娜 | 高阶 / 速切节奏 | `pro` / 开 |
| 第三章：冠军之路 | `ch3-3` 谕示裁定洪流 | 那维莱特 / 芙宁娜 / 枫原万叶 | 冠军 / 控场运营 | `pro` / 开 |
| 第三章：冠军之路 | `ch3-4` 终极巅峰试炼 · 璃月双核压阵 | 胡桃 / 行秋 / 钟离 | 冠军 / 进攻速攻 | `pro` / 开 |

---

## 4. 自动化测试与基准结果（Mock & 本地策略）

1. **构建与类型检查**：`npm run build` & `npm run typecheck` 全通过（`@gitcg/shared` / `@gitcg/server` / `@gitcg/client`）。
2. **Vitest 单元与服务端集成测试**（`npm test`）：
   - `15 passed (15)`，共计 `52 passed (52)`；
   - 其中 [pveAi.test.ts](file:///Users/tony.li/Antigravity%20workspace/playground/games/polaris-gitcg/packages/server/test/pveAi.test.ts) 全 6 项覆盖：12 关牌组合法性、`AIContextBuilder` 隐私隔离、`thinking` 开关/JSON Mode/超时/429/402/空响应/`AbortSignal` 取消、越界 `actionId`/过期状态丢弃、完整对局全请求类型，以及 `/api/pve/stages` 防密钥泄露、`pve:start`/`pve:restart` 和并发 PvP 互不阻塞。
   - 既有 PvP 测试及 1,050 场无头自博弈测试零回归。
3. **本地启发式 AI vs 随机测试机器人基准**（`npm run test:pve-bench`）：
   - 20 局完整无投降对抗：本地启发式 AI **20 胜 / 0 负 / 0 平（胜率 100%）**，平均回合数 `7.1`，本地快速短路 `40` 次，启发式决策 `1047` 次，0 次报错。
4. **Playwright 多浏览器离线 E2E**（`npm run test:e2e`）：
   - `8 passed, 5 skipped`（含 [pve.spec.ts](file:///Users/tony.li/Antigravity%20workspace/playground/games/polaris-gitcg/e2e/pve.spec.ts) 启动本地 Mock DeepSeek 端点全流程，以及 `chromium-desktop`、`chromium-wide`、`chromium-mobile` 390px 零溢出、`webkit-desktop` 回归）。
   - 真实游戏截图已保存并目视验收：`13_pve_campaign.png`、`14_pve_practice.png`、`15_pve_battle.png`、`16_pve_result_stars.png`。

---

## 5. 真实 DeepSeek API 状态与安全配置指南

> **重要声明**：当前开发及测试环境中服务端环境变量 `DEEPSEEK_API_KEY` 未设置，因此以上自动化测试均通过 **HTTP Mock 服务端点与本地启发式策略** 完成，**尚未执行针对 `https://api.deepseek.com` 的真实线上 API 付费对局验证**，不以 Mock 测试替代真实模型效果与费用实测。

### 本地安全配置与运行方法

1. 在 `games/polaris-gitcg/` 目录下从模板复制 `.env`（已被 `.gitignore` 忽略，**切勿提交至 Git**）：
   ```bash
   cp .env.example .env
   # 编辑 .env，仅在 DEEPSEEK_API_KEY= 处填入你的服务端密钥
   ```
2. 执行真实 DeepSeek API 基准测试（将运行 2 局真实 `deepseek-flash` vs 本地启发式对战并打印真实延迟、命中率与费用报告）：
   ```bash
   cd games/polaris-gitcg
   set -a && source .env && set +a
   npm run test:pve-bench -- --real-deepseek
   ```
3. 本地启动体验完整 PvE 与 PvP：
   ```bash
   cd games/polaris-gitcg
   set -a && source .env && set +a
   npm run build && PATH_PREFIX=/gitcg HOST=127.0.0.1 PORT=3015 node packages/server/dist/index.js
   ```
   浏览器打开 `http://127.0.0.1:3015/gitcg/`，进入「冒险闯关」或「自由练习」即可开始人机对决。

---

## 6. 已知局限与后续建议

1. 真实 `https://api.deepseek.com` 在各章节（尤其开启 `thinking` 的第 3 章 `deepseek-v4-pro`）下的平均思考耗时与每局 Token 消耗，需在填入 `DEEPSEEK_API_KEY` 后通过 `--real-deepseek` 基准实测后微调 `DEEPSEEK_TIMEOUT_MS`（当前默认 `8000ms`）与 `GITCG_AI_TOTAL_DECISION_BUDGET_MS`（当前默认 `12000ms`）。
2. 客户端通关进度与星级记录目前保存在浏览器 `localStorage`（`polaris:gitcg:pveProgress:v1`），更换浏览器或清理缓存会重置本地进度。
3. 本阶段按要求暂未接入自主模型训练、MCTS 搜索、联机 PvE 观战或特殊 Boss 规则扩展。
