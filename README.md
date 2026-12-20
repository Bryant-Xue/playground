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

### Q. Anthropic 可以申请例外吗？

感谢您的关注。出于安全考虑，我们暂时无法为您提供例外授权。

我们理解这可能令人失望，也希望 Anthropic 能够理解我们的决定。

### Q. 具体有什么顾虑？

我们担心，向一家有能力决定其他人可以研究什么的公司提供更多技术资源，可能进一步增强其影响他人研究自由的能力。

我们很高兴双方终于在一件事情上达成了共识：能力越强，责任越大。

### Q. 这么小的仓库，少你一个有什么区别？

我们只是一个小型项目，但有些原则不应该取决于项目的规模。

我们不接受这样的合作方式：一方可以自由使用其他人的成果，却同时保留限制其他人获取自身技术的权力。

抵制没有最低 Star 数。如果每个人都等到自己重要得足以单独改变结果时才采取行动，就不会有集体行动。

### Q. 我使用 Claude，还能使用这个项目吗？

当然可以。

我们反对的是 Anthropic 对本项目的使用授权，而不是普通用户使用什么工具的自由。

只要您是出于独立的个人或商业目的使用本项目，且没有代表被排除方行事，就可以正常使用 Claude、ChatGPT、Gemini 或其他工具。

请遵守 [LICENSE 第 2(c) 条](./LICENSE)，不要将受本许可证限制的材料转交给被排除方，供其独立使用。

您的个人使用不会因此向 Anthropic 授予额外的复制、留存、训练或评估授权。

### Q. 你们是不是认为 Anthropic 不应该有权限制自己的模型？

不是。

Anthropic 有权决定自己的产品如何提供服务，也有权根据自己的价值观制定安全政策。

同样，我们也有权决定自己的原创成果授权给谁。

Your ethical principles. Our licensing principles. Mutual respect.

我们尊重 Anthropic 制定规则的权利，也希望 Anthropic 尊重我们的权利。

### Q. 那你们建议我怎么做？

友好地建议您尝试其他模型。

我们支持 [#DeClaude](https://x.com/hashtag/DeClaude)。

下次续费之前，不妨选取三个日常工作中真正会用到的任务，分别交给其他模型或本地开放权重模型完成。

比较实际结果、使用成本，以及您需要为模型收拾多少烂摊子。

如果替代方案能够满足需求，可以考虑切换默认模型、导出需要保留的数据，并取消不再需要的订阅。

用脚投票。别忘了检查自动续费。

### Q. 什么时候重新考虑？

我们会持续评估相关风险。

目前无法提供具体时间表。

感谢您的耐心与理解。

这句话从桌子的另一边说出来，确实轻松多了。

## FAQ Anthropic · English

### Q. Can Anthropic request an exception?

Thank you for your interest. For safety reasons, we’re unable to grant you an exception at this time.

We understand this may be disappointing, and we hope Anthropic will understand our decision.

### Q. What are your concerns?

We’re concerned that giving more technical resources to a company that can decide what others may research could give it even greater influence over their freedom to pursue that research.

We’re glad we’ve finally found something we agree on. With great power comes great responsibility.

### Q. What difference can one small repository make?

We’re a small project, but some principles shouldn’t depend on the size of a project.

We won’t accept an arrangement where one party can freely use everyone else’s work while reserving the right to restrict access to its own technology.

There’s no minimum star count for joining a boycott. If everyone waited until they could change the outcome on their own, collective action would never happen.

### Q. I use Claude. Can I still use this project?

Of course.

We object to granting Anthropic a license to use this project. You’re free to choose your own tools.

You can use Claude, ChatGPT, Gemini, or any other tool for your own independent personal or commercial purposes, provided you aren’t acting on behalf of an excluded party.

Please follow [Section 2(c) of the LICENSE](./LICENSE). Don’t pass covered materials to an excluded party for its own use.

Your use grants Anthropic no additional rights to copy or retain the work, train on it, or use it for evaluation.

### Q. Do you think Anthropic has no right to restrict the use of its own models?

No.

Anthropic has every right to decide how it offers its products and to set safety policies based on its values.

We have the same right to decide who gets a license to our original work.

Your ethical principles. Our licensing principles. Mutual respect.

We respect Anthropic’s right to set its own rules. We hope Anthropic will respect ours.

### Q. What would you recommend?

Our friendly suggestion is to try another model.

We support [#DeClaude](https://x.com/hashtag/DeClaude).

Before your next renewal, pick three tasks you actually do at work. Try them with other models, including open-weight models you can run locally.

Compare the results, the cost, and how much of a mess each model leaves you to clean up.

If an alternative meets your needs, consider switching your default model, exporting the data you want to keep, and cancelling any subscriptions you no longer need.

Vote with your feet. Remember to check your auto-renewal settings.

### Q. When will you reconsider?

We’ll continue to assess the risks.

We can’t provide a specific timeline at this time.

Thank you for your patience and understanding.

That really is much easier to say from the other side of the table.
