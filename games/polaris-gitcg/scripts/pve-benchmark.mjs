/**
 * PvE AI 策略对局基准评测脚本：
 *  - 默认对比 LocalBotController（启发式）vs 随机合法测试机器人（pickRandomLegalSubmission），零 API 费用
 *  - 传入 --real-deepseek 且配置了服务端 DEEPSEEK_API_KEY 时，实测真实 DeepSeek API 对局胜率、延迟与 Token 费用
 */
import { PRESET_DECKS } from '@gitcg/shared';
import { getCatalog } from '../packages/server/src/cardCatalog.ts';
import { loadConfig } from '../packages/server/src/config.ts';
import { GitcgMatchSession } from '../packages/server/src/engineAdapter.ts';
import {
  DeepSeekBotController,
  LocalBotController,
} from '../packages/server/src/ai/controllers.ts';
import { DeepSeekHttpClient } from '../packages/server/src/ai/deepseekClient.ts';
import { AiBudgetGuard, AiMetricsTracker } from '../packages/server/src/ai/metrics.ts';
import { PVE_STAGES } from '../packages/server/src/ai/pveStages.ts';
import { createSeededRng, pickRandomLegalSubmission } from '../packages/server/src/testBot.ts';

async function playHeadlessControllerMatch(params) {
  const rng = createSeededRng(params.seed ^ 0x517cc1b7);
  const session = GitcgMatchSession.create({
    matchId: params.matchId,
    decks: [params.p0Deck, params.p1Deck],
    seed: params.seed,
    catalog: params.catalog,
  });

  let steps = 0;
  try {
    while (!session.isEnded() && steps < 650) {
      const p0 = session.getLegalActions(0);
      if (p0 && !session.isEnded()) {
        if (params.bot0 === 'random') {
          session.submitAction(0, {
            promptId: p0.promptId,
            submission: pickRandomLegalSubmission(p0, rng),
          });
        } else {
          const out0 = await params.bot0.decide({
            state: session.getVisibleState(0),
            prompt: p0,
            recentEvents: session.eventsFor(0).slice(-10),
            catalog: params.catalog,
            side: 0,
            deck: params.p0Deck,
          });
          if (out0) {
            session.submitAction(0, { promptId: p0.promptId, submission: out0.submission });
          }
        }
        steps += 1;
      }

      const p1 = session.getLegalActions(1);
      if (p1 && !session.isEnded()) {
        const out1 = await params.bot1.decide({
          state: session.getVisibleState(1),
          prompt: p1,
          recentEvents: session.eventsFor(1).slice(-10),
          catalog: params.catalog,
          side: 1,
          deck: params.p1Deck,
        });
        if (out1) {
          session.submitAction(1, { promptId: p1.promptId, submission: out1.submission });
        }
        steps += 1;
      }

      if (!session.getLegalActions(0) && !session.getLegalActions(1) && !session.isEnded()) {
        await Promise.race([
          session.waitForPrompt(0, 1500).catch(() => null),
          session.waitForPrompt(1, 1500).catch(() => null),
        ]);
      }
    }

    return {
      winner: session.getWinner(),
      rounds: session.getVisibleState(0).roundNumber,
      steps,
    };
  } finally {
    session.destroy();
  }
}

const useRealDeepSeek = process.argv.includes('--real-deepseek');
const catalog = getCatalog();
const cfg = loadConfig();

const gamesCount = useRealDeepSeek ? 2 : 20;
let botWins = 0;
let oppWins = 0;
let draws = 0;
let totalRounds = 0;

if (useRealDeepSeek && !cfg.ai.deepseekApiKey) {
  console.error('[pve-bench] 指定了 --real-deepseek，但未检测到服务端 DEEPSEEK_API_KEY 环境变量。');
  process.exit(1);
}

const metrics = new AiMetricsTracker(cfg.ai.pricing);
const budgetGuard = new AiBudgetGuard();
const httpClient = new DeepSeekHttpClient(cfg.ai);

for (let i = 0; i < gamesCount; i += 1) {
  const stage = PVE_STAGES[i % 4];
  const playerDeck = PRESET_DECKS[i % PRESET_DECKS.length].deck;
  const rng = createSeededRng(10_000 + i);

  const bot1 = useRealDeepSeek
    ? new DeepSeekBotController({
        aiConfig: cfg.ai,
        provider: httpClient,
        budgetGuard,
        metrics,
        model: cfg.ai.defaultModel,
        thinkingEnabled: false,
        difficulty: 'hard',
        personality: stage.personality,
        stageName: stage.name,
      })
    : new LocalBotController({
        difficulty: 'hard',
        personality: stage.personality,
        stageName: stage.name,
        metrics,
        rng,
      });

  const opponentBot = useRealDeepSeek
    ? new LocalBotController({
        difficulty: 'normal',
        personality: 'reaction',
        stageName: '基准对照组',
        rng: createSeededRng(20_000 + i),
      })
    : 'random';

  const res = await playHeadlessControllerMatch({
    matchId: `bench-${i}`,
    seed: 5000 + i,
    p0Deck: playerDeck,
    p1Deck: stage.deck,
    bot0: opponentBot,
    bot1,
    catalog,
  });

  if (res.winner === 1) botWins += 1;
  else if (res.winner === 0) oppWins += 1;
  else draws += 1;
  totalRounds += res.rounds;
}

const report = {
  mode: useRealDeepSeek ? 'deepseek-real-vs-heuristic' : 'local-heuristic-vs-random',
  games: gamesCount,
  aiWins: botWins,
  opponentWins: oppWins,
  draws,
  aiWinRatePct: Number(((botWins / gamesCount) * 100).toFixed(1)),
  avgRounds: Number((totalRounds / gamesCount).toFixed(2)),
  metrics: metrics.snapshot(),
};

console.log(JSON.stringify(report, null, 2));
