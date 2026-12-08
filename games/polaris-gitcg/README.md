# Polaris 七圣召唤（Genius Invokation TCG · Beta RC）

基于 [Piovium `@gi-tcg/core@0.21.0` & `@gi-tcg/data@0.21.0`](https://github.com/piovium/genius-invokation) 构建的 Polaris Playground 独立多人联机七圣召唤游戏服务，目标游戏版本锁定为 **v7.1.0**（当前已达成 **Phase 5 Beta Release Candidate**）。

## 许可证与版权声明（AGPL-3.0）

- 本模块（`games/polaris-gitcg/`）基于上游 AGPL-3.0 开源引擎 `@gi-tcg/core` 与 `@gi-tcg/data` 开发，因此整个 `games/polaris-gitcg/` 独立服务模块采用 **AGPL-3.0-or-later** 许可证发布（见 [LICENSE](./LICENSE)、[THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md) 及运行时接口 `GET /api/legal`）。
- 美术与音频素材：仓库默认全部使用原创矢量 SVG 与离线 Web Audio 合成音效，**绝不包含或公网再分发米哈游（HoYoverse）版权原画**，零外部 CDN 依赖。支持玩家与私有主机管理员按 `definitionId` 本地导入合规素材包（详见 [ASSETS_LICENSE.md](./docs/ASSETS_LICENSE.md)）。
- 主游戏大厅（`lobby/`）与平台内其余 MIT 游戏模块仅通过 HTTP 健康检查、房间查询接口及 URL 跳转松耦合集成，完整保留原有平台架构与 MIT 许可边界。

## 目录结构

```text
games/polaris-gitcg/
├── packages/
│   ├── shared/   # 联机协议、图鉴/构筑契约、白名单状态视图、预设牌组与 14 类素材映射系统
│   ├── server/   # 独立 Node 22 HTTP + Socket.IO 服务端（esbuild 降级、官方分享码、RNG、测试 Bot）
│   └── client/   # React + Tailwind 完整前端（大厅/图鉴/构筑器/含 SVG 特效牌桌/移动端适配）
├── e2e/          # Playwright 多浏览器/移动端端到端测试与自然击杀录像
├── scripts/      # build-vendor/server、audit-cards、asset-pack、self-play-benchmark、perf-benchmark
├── deploy/beta/  # Beta 隔离部署包（PORT=3015、/gitcg-beta/* Caddyfile、systemd 与回滚脚本）
└── docs/         # BETA_TEST_REPORT / SELF_PLAY_REPORT / PERF_AND_HOSTING_REPORT / ASSETS_LICENSE / screenshots / recordings
```

## 朋友双浏览器 / 局域网双设备快速启动指南

```bash
cd games/polaris-gitcg
npm install
npm run build
```

### 方式 A：单机双浏览器窗口试玩

1. 启动服务端并配合任意反向代理（或在开发模式下直接运行开发热更新服务器）：
   ```bash
   npm run dev:server   # 监听 127.0.0.1:3005
   npm run dev:client   # 启动 Vite 前端开发服务器 :5177（已自动代理 /gitcg/）
   ```
2. 浏览器窗口 1 打开 `http://localhost:5177/gitcg/`：输入昵称并点击 **创建七圣召唤房间**，复制房间链接。
3. 浏览器窗口 2（无痕窗口或另一浏览器）打开房间链接：输入昵称 -> 点击 **加入房间** -> **准备就绪** -> 房主点击 **开始对局**。

### 方式 B：局域网双设备（手机 + 电脑）共玩

1. 在电脑运行 `HOST=0.0.0.0 npm run dev:server` 与 `npm run dev:client -- --host 0.0.0.0`。
2. 另一台手机/电脑连接同一 Wi-Fi，浏览器访问 `http://<主机局域网IP>:5177/gitcg/`，加入同一房间代码即可。
3. （可选）挂载本地合规卡面资源包：`npm run assets:import -- --from /path/to/your-art --out ./assets-pack` 并重启服务端（或将文件夹拖入页面右上角「🎨 素材资源」本地即时加载）。

## 常用构建与验证命令（Node 22+）

```bash
npm run build           # 构建 vendor + shared + server + client
npm run typecheck       # 全工作区 TypeScript 校验
npm run audit:cards     # 校验 v7.1.0 全量卡牌数据与 629 分享码
npm test                # 运行 14 个 Vitest 测试文件（46 条用例）
npm run test:selfplay   # 多进程运行 1,050 局全牌池随机合法自博弈压测
npm run test:perf       # 运行 20 并发房间（40 客户端）性能与内存基准
npm run test:e2e        # 运行桌面/宽屏/移动端 Chromium + WebKit Playwright E2E
npm run assets:template # 导出 v7.1.0 全量素材 ID 映射清单
npm run assets:verify -- --dir ./assets-pack  # 离线校验本地扩展素材包完整性
```

生产 Beta 隔离部署指南请参阅 [deploy/beta/BETA_DEPLOY.md](./deploy/beta/BETA_DEPLOY.md)。
