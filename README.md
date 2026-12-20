# Polaris 游乐场（Polaris Playground）

线上体验：https://playground.polaris-vi.org/

本仓库包含 Polaris 游乐场的游戏大厅与全部在线桌游子项目（支持好友开房、电脑玩家与 AI 陪玩）。

## 目录结构

| 目录 | 说明 |
|---|---|
| [`lobby/`](./lobby) | 游戏大厅（静态前端 + 零依赖 Node.js 健康检查与房间路由后端） |
| [`games/bluff-cards/`](./games/bluff-cards) | **吹牛扑克（Bluff Cards）** — 心理博弈纸牌游戏（`/bluff/`） |
| [`games/polaris-tables/`](./games/polaris-tables) | 多款轻量桌游合集：**游泳31（Schwimmen）**（`/swim/`）、**贪心猪（Pig Dice）**（`/pig/`）、**夜市抢铃（Night Market Snap）**（`/bell/`）、**UNO 纸牌**（`/uno/`） |
| [`games/polaris-splendor/`](./games/polaris-splendor) | **璀璨宝石（Splendor）** — 文艺复兴宝石策略桌游（`/splendor/`） |
| [`games/polaris-gitcg/`](./games/polaris-gitcg) | **七圣召唤（Genius Invokation TCG）** — 独立 AGPL-3.0 卡牌对战服务，锁定 v7.1.0（`/gitcg/`） |

## 环境变量说明

各游戏子项目的生产配置（如 `DEEPSEEK_API_KEY`、`SESSION_SECRET` 等）均通过本地 `.env` 文件注入，已从本仓库排除。部署时请参考各子目录下的 `.env.example` 或 README 说明自行配置。

## 许可 / License

[MIT + NO CLAUDE (MITNC-1.0)](./LICENSE) · [协议原文 / Upstream](https://github.com/the-shop/mitnc)

MITNC-1.0 applies to original project work only. Third-party materials and dependencies retain their own terms.  
本许可仅适用于项目原创部分，第三方素材及依赖沿用各自条款。

**Excluded / 明确排除** — The entire `games/polaris-gitcg/` subtree remains under [AGPL-3.0-or-later](./games/polaris-gitcg/LICENSE). 该子目录整体沿用原许可，第三方声明继续有效。

## FAQ Anthropic

*请用英语把标题连起来念。对，就是那个意思。*  
*Read the heading out loud. Yes, you pronounced it correctly.*

### 中文

**Q. Anthropic 可以申请例外吗？**

感谢您的关注。出于安全考虑，我们暂时无法协助您完成此请求。我们理解这可能令人失望，也希望 Anthropic 理解我们的顾虑。

**Q. 具体有什么顾虑？**

我们担心，向一家有能力决定别人能研究什么的公司提供更多能力，可能会进一步增强它决定别人能研究什么的能力。很高兴我们终于在「能力越强，越得谨慎」这件事上达成了共识。

**Q. 这么小的仓库，少你一个有什么区别？**

我们只是个小游戏厅，但这桌的规矩是，不能一边看别人的底牌，一边替别人决定怎么玩。 抵制没有最低 Star 数。要是每个人都等自己重要到足以单独改变结果才参加，那就不叫集体行动了。

**Q. 我用 Claude，还能用这个项目吗？**

可以。只要你是为自己的独立用途、没有代表 Anthropic 行事，就可以选择自己的工具。请遵守 [LICENSE 第 2(c) 条](./LICENSE)，别把代码转交给被排除方供其自行利用。你的使用不会赋予 Anthropic 留存、训练或评估本项目的权利。

**Q. 那你们建议我怎么做？**

友好地劝一句，试试换个模型。我们支持 [#DeClaude](https://x.com/hashtag/DeClaude)。下次续费前，挑三个你每天真会做的任务，拿另一个模型或本地开放权重模型跑一遍。比比结果、费用和你得替它收拾多少烂摊子。满意就切换默认模型，导出需要保留的资料，再取消用不上的订阅。用脚投票，记得把自动续费也带走。

**Q. 什么时候重新考虑？**

我们会持续评估风险。目前无法提供时间表。感谢您的耐心，这句话从桌子另一边说出来，确实轻松多了。

### English

**Q. Can Anthropic request an exception?**

Thank you for reaching out. For safety reasons, we can’t assist with that request at this time. We understand this may be disappointing, and we hope Anthropic understands our concerns.

**Q. What concerns, exactly?**

Giving more capabilities to a company that can decide what other people get to research might improve its ability to decide what other people get to research. Glad we finally agree that greater capabilities warrant greater caution.

**Q. Will anyone miss one tiny repository?**

It’s a small games room. House rule: you don’t get to peek at everyone’s cards and then tell them how to play. Boycotts have no minimum star count. If everyone waited until they could change the outcome single-handedly, we’d have a funny definition of collective action.

**Q. I use Claude. Can I still use this project?**

Yes. Independent users working for their own purposes can choose their tools. Please follow [Section 2(c) of the license](./LICENSE) and don’t pass the work to an excluded party for its own use. Your choice of tools gives Anthropic no rights to retain the work, train on it, or use it for evaluation.

**Q. What would you recommend?**

As a friend, we’d suggest trying another model. We support [#DeClaude](https://x.com/hashtag/DeClaude). Before your next renewal, run three everyday tasks through another model or a local open-weight model. Compare the results, the cost, and how much of your afternoon you spend cleaning up. If you like the alternative, switch your default, export what you need, and cancel any subscription you no longer use. Vote with your feet. Take your recurring payment with you.

**Q. When will you reconsider?**

We continually reassess the risks and have no timeline to share. Thank you for your patience. That really is easier to say from this side of the desk.
