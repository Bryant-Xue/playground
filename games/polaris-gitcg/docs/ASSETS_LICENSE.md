# 七圣召唤美术与音频资源覆盖率及许可清单

## 1. 合规原则与版权边界

- 本仓库（`games/polaris-gitcg`）严格遵守 **零外部 CDN / 零运行时第三方 API / 零未授权版权图像再分发** 原则。
- 上游 `@gi-tcg/assets-manager` 默认向 `https://static-data.piovium.org/` 请求的游戏内美术原画版权归属米哈游（HoYoverse），**未打包也不捆绑在本仓库中**。
- 在阻断全部外部互联网连接的浏览器端到端验证中，客户端所有静态图标、桌面贴图与音效均完全从本机服务器加载并正常运行。

---

## 2. 13 类游戏资源覆盖率与许可明细

| 资源类别 | 应有数量 | 内置原创本地矢量/合成覆盖 | 外部正式立绘导入支持 | 许可协议 |
| --- | ---: | ---: | --- | --- |
| **元素图标** (`elements/*.svg`) | 9 | 9 (100%) | 支持 | Polaris 原创 SVG（AGPL-3.0-or-later 兼容） |
| **元素骰面** (`dice/*.svg`) | 8 | 8 (100%) | 支持 | Polaris 原创八面骰 SVG |
| **武器类型图标** (`weapons/*.svg`) | 6 | 6 (100%) | 支持 | Polaris 原创矢量 SVG |
| **卡牌背面** (`card-back.svg`) | 1 | 1 (100%) | 支持 | Polaris 原创 SVG |
| **游戏桌面背景** (`board-bg.svg`) | 1 | 1 (100%) | 支持 | Polaris 原创 SVG |
| **圣遗物/天赋/料理/场地/伙伴/道具等通用图标** (`icons/*.svg`) | 12 | 12 (100%) | 支持 | Polaris 原创 SVG |
| **元素反应特效** (`BattleBoard` / CSS 事件驱动动画) | 11 | 11 (100%) | — | Polaris 前端代码实现 |
| **游戏音效** (`soundEngine.ts`, 15 种提示音) | 15 | 15 (100%) | 支持 | Web Audio API 离线程序合成（无版权外部音频文件） |
| **标准角色牌立绘** (`characterPortraits`) | 147 | 147 分层元素+武器+数值卡面回退 | 支持按 `characterId` 批量替换 | 占位为 Polaris 原创 SVG；正式立绘可由玩家本地自行导入 |
| **角色头像** (`characterAvatars`) | 147 | 147 元素徽章回退 | 支持按 `characterId` 批量替换 | 同上 |
| **标准行动牌插画** (`cardArtworks`) | 482 | 482 类型纹章+费用+边框卡面回退 | 支持按 `cardId` 批量替换 | 同上 |
| **召唤物图片** (`summonArtworks`) | 107 | 107 召唤法阵图标回退 | 支持按 `entityId` 批量替换 | 同上 |
| **状态图标** (`statusIcons`) | 459 | 459 状态纹章图标回退 | 支持按 `entityId` 批量替换 | 同上 |

---

## 3. 本地批量导入与替换方式（面向玩家与自托管管理员）

所有资源均通过 `packages/shared/src/assets.ts` 的稳定定义 ID 映射，**无需改动规则引擎或代码即可热替换**：

1. **玩家浏览器本地目录直传**：
   - 点击七圣召唤界面右上角 **「🎨 素材资源」->「导入本地素材文件夹」**，选择包含 `manifest.json` 或按 `<id>.png|webp|jpg|svg` 命名的本地目录（如 `portraits/1301.webp`、`cards/333001.webp`、`card-back.png`、`board-bg.jpg`）。
   - 素材仅通过浏览器内存 `Blob URL` 加载，不上传至服务端，且若某张图片加载失败将自动通过 `markAssetUrlBroken()` 回退至内置矢量样式。
2. **自托管服务端目录挂载**：
   - 设置环境变量 `GITCG_ASSET_PACK_DIR=/path/to/your-local-pack`（内含 `manifest.json` 与图片文件），服务端自动挂载 `/assets-pack` 并下发 `/api/assets/manifest`。
