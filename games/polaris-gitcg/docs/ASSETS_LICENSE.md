# 七圣召唤美术与音频资源覆盖率及许可清单（Phase 5 Beta 版）

## 1. 上游调研结论与版权边界

经过对 `@gi-tcg/assets-manager@0.21.0` 源码、`https://github.com/piovium/genius-invokation`、`https://github.com/piovium/deck-vision` 及 `https://static-data.piovium.org/api/v5` 的实测调查：

- **上游数据接口能力**：Piovium 静态资源站按 `v7.1.0` 提供精确匹配本服务端卡牌 ID 的 `CHS/characters`（155 项）、`CHS/entities`（1,347 项）与 `/image/raw/{cardFace|icon|skillIcon|buffIcon}` 及 `/image/{id}?thumbnail=true&type=cardFace`（`image/webp`）。注意 `/data/latest/...` 已包含超前于 `v7.1.0` 的后续版本数据，任何同期或导入均严格按**本服务端锁定的 `v7.1.0` 卡牌 ID**过滤，绝不覆盖游戏数值与规则。
- **版权与仓库合规**：原版角色立绘、行动牌插画、技能图标等美术资产版权归属米哈游（**HoYoverse / miHoYo**）；上游 `piovium/genius-invokation` 与 `piovium/deck-vision` 本身均不将官方图片提交到开源 Git 仓库中，而是运行时按需下载至本地缓存。
- **零未授权再分发原则**：`games/polaris-gitcg` 仓库及 Git 提交历史**严禁包含任何受版权保护的 HoYoverse 图片文件**（`assets-pack/` 已加入 `.gitignore`），也不在浏览器运行期自动直连外部 CDN 或使用生成式 AI 伪造卡面。

---

## 2. 14 类游戏资源覆盖率与许可明细

| 资源类别 | 应有数量 | 内置原创本地矢量/合成覆盖 | 本地导入/缩略图支持 | 许可协议 |
| --- | ---: | ---: | --- | --- |
| **元素图标** (`elements/*.svg`) | 9 | 9 (100%) | 支持 | Polaris 原创 SVG（AGPL-3.0-or-later） |
| **元素骰面** (`dice/*.svg`) | 8 | 8 (100%) | 支持 | Polaris 原创八面骰 SVG |
| **武器类型图标** (`weapons/*.svg`) | 6 | 6 (100%) | 支持 | Polaris 原创矢量 SVG |
| **卡牌背面** (`card-back.svg`) | 1 | 1 (100%) | 支持 | Polaris 原创 SVG |
| **游戏桌面背景** (`board-bg.svg`) | 1 | 1 (100%) | 支持 | Polaris 原创 SVG |
| **圣遗物/天赋/料理/场地/伙伴/道具等通用图标** (`icons/*.svg`) | 12 | 12 (100%) | 支持 | Polaris 原创 SVG |
| **元素反应特效** (`BattleEffectsOverlay.tsx` + CSS) | 11 | 11 (100%) | — | Polaris 原创 SVG 徽章与光弧特效 |
| **游戏音效** (`soundEngine.ts`, 15 种提示音) | 15 | 15 (100%) | 支持 | Web Audio API 离线合成（支持 0–100% 音量调节） |
| **标准角色牌立绘** (`characterPortraits`) | 147 | 147 分层元素+武器+数值回退 | 支持原图 + `thumbnails` | 占位为 Polaris 原创 SVG；官方立绘可本地自行导入 |
| **角色头像** (`characterAvatars`) | 147 | 147 元素徽章回退 | 支持 | 同上 |
| **角色技能图标** (`skillIcons`) | 511 | 511 通用技能星徽回退 | 支持 | 同上 |
| **标准行动牌插画** (`cardArtworks`) | 482 | 482 类型纹章+费用+边框回退 | 支持原图 + `thumbnails` | 同上 |
| **召唤物图片** (`summonArtworks`) | 107 | 107 召唤法阵图标回退 | 支持 | 同上 |
| **状态图标** (`statusIcons`) | 459 | 459 状态纹章图标回退 | 支持 | 同上 |

---

## 3. 自动化本地资源包工具链（`scripts/asset-pack.mjs`）

所有图片均按稳定 `definitionId`（或技能 ID）映射，并在列表视图自动使用 `thumbnails`、详情大图弹窗按需加载高清原图：

1. **生成标准 v7.1.0 映射模板（离线）**：
   ```bash
   npm run assets:template
   ```
2. **从个人本地目录批量导入并自动校验魔数 / 去重 / 用 `sips` 生成缩略图**：
   ```bash
   npm run assets:import -- --from /path/to/your-art --out ./assets-pack --license "Personal Local Pack"
   ```
   - 自动识别 `characters/`、`cards/`、`skills/`、`summons/` 与 `manifest.json` 映射。
   - 自动跳过损坏图像（魔数校验）与统计 SHA-256 重复内容组。
3. **可选私有内测环境一次性显式授权拉取（仅供管理员个人非商业内测机器使用，绝不自动运行或入库）**：
   ```bash
   npm run assets:sync -- --ack-personal-noncommercial --out ./assets-pack
   ```
4. **完全离线校验已导入目录完整性与 v7.1.0 版本边界**：
   ```bash
   npm run assets:verify -- --dir ./assets-pack
   ```
5. **服务端自动挂载**：若 `games/polaris-gitcg/assets-pack/manifest.json` 存在（或设置 `GITCG_ASSET_PACK_DIR`），服务端启动时自动静态挂载 `/assets-pack` 并向前端下发 `/api/assets/manifest`。
6. **玩家浏览器直传**：点击前端顶部「🎨 素材资源 -> 导入本地素材文件夹」，仅经浏览器内存 `Blob URL` 渲染，不上传到任何服务端；若图片缺失或损坏，经 `markAssetUrlBroken()` 无条件降级回内置矢量卡面。
