import {
  PRESET_DECKS,
  type DeckSpec,
  type LegalActionView,
  type PendingPromptView,
  type PlayerActionSubmission,
  type PlayerSide,
} from '@gitcg/shared';
import { getCatalog, type GitcgCatalog } from './cardCatalog.js';
import { validateDeck } from './deckValidator.js';
import { GitcgMatchSession } from './engineAdapter.js';

export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(arr: readonly T[], rng: () => number): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const SINGLETON_TAGS = new Set(['GCG_TAG_LEGEND', 'GCG_TAG_CARD_BLESSING']);

/**
 * 基于已通过 v7.1.0 审计的 147 角色与 482 行动牌池构造合法随机 PvP 牌组（仅用于测试与自博弈基准）。
 */
export function generateSeededRandomValidDeck(
  catalog: GitcgCatalog = getCatalog(),
  seed = Date.now(),
): DeckSpec {
  const rng = createSeededRng(seed);
  const pub = catalog.toPublicCatalog();
  const charPool = shuffled(pub.characters, rng);
  const selectedChars = charPool.slice(0, 3);
  const charIds = selectedChars.map((c) => c.id);
  const charIdSet = new Set(charIds);

  const charTags: string[] = [];
  for (const ch of selectedChars) charTags.push(...ch.tags);

  const eligibleActions = pub.actionCards.filter((card) => {
    if (card.relatedCharacterId !== null && !charIdSet.has(card.relatedCharacterId)) return false;
    if (card.relatedCharacterTags.length > 0) {
      const rem = charTags.slice();
      for (const reqTag of card.relatedCharacterTags) {
        const idx = rem.indexOf(reqTag);
        if (idx === -1) return false;
        rem.splice(idx, 1);
      }
    }
    return true;
  });

  const actionPool = shuffled(eligibleActions, rng);
  const cards: number[] = [];
  const counts = new Map<number, number>();
  let legendUsed = false;

  for (const card of actionPool) {
    if (cards.length >= 30) break;
    const isLegend = card.tags.includes('GCG_TAG_LEGEND');
    if (isLegend && legendUsed) continue;
    const isSingleton = card.tags.some((t) => SINGLETON_TAGS.has(t));
    const maxCopies = isSingleton ? 1 : 2;
    const addCopies = rng() < 0.65 && maxCopies === 2 && cards.length <= 28 ? 2 : 1;
    for (let k = 0; k < addCopies && cards.length < 30; k += 1) {
      const cur = counts.get(card.id) ?? 0;
      if (cur >= maxCopies) break;
      cards.push(card.id);
      counts.set(card.id, cur + 1);
      if (isLegend) legendUsed = true;
    }
  }

  // 兜底补齐 30 张
  for (const card of actionPool) {
    if (cards.length >= 30) break;
    if (card.tags.includes('GCG_TAG_LEGEND') && legendUsed) continue;
    const maxCopies = card.tags.some((t) => SINGLETON_TAGS.has(t)) ? 1 : 2;
    while ((counts.get(card.id) ?? 0) < maxCopies && cards.length < 30) {
      cards.push(card.id);
      counts.set(card.id, (counts.get(card.id) ?? 0) + 1);
      if (card.tags.includes('GCG_TAG_LEGEND')) {
        legendUsed = true;
        break;
      }
    }
  }

  const candidate: DeckSpec = { characters: charIds, cards };
  return validateDeck(candidate, catalog).ok ? candidate : PRESET_DECKS[Math.floor(rng() * PRESET_DECKS.length)]!.deck;
}

export function pickRandomLegalSubmission(
  prompt: PendingPromptView,
  rng: () => number,
): PlayerActionSubmission {
  switch (prompt.method) {
    case 'switchHands': {
      const picks = prompt.handCardIds.filter(() => rng() < 0.3);
      return { method: 'switchHands', removedHandIds: picks };
    }
    case 'chooseActive': {
      const idx = Math.floor(rng() * prompt.candidateIds.length);
      return { method: 'chooseActive', activeCharacterId: prompt.candidateIds[idx]! };
    }
    case 'rerollDice': {
      const mask = prompt.dice.filter(() => rng() < 0.35);
      return { method: 'rerollDice', diceToReroll: mask };
    }
    case 'selectCard': {
      const idx = Math.floor(rng() * prompt.candidateDefinitionIds.length);
      return { method: 'selectCard', selectedDefinitionId: prompt.candidateDefinitionIds[idx]! };
    }
    case 'action': {
      const valid = prompt.actions.filter((a) => a.valid);
      const nonEnd = valid.filter((a) => a.kind !== 'declareEnd');
      if (nonEnd.length === 0) {
        const end = valid.find((a) => a.kind === 'declareEnd') ?? valid[0]!;
        return { method: 'action', chosenActionIndex: end.index, usedDice: end.autoSelectedDice };
      }
      // 随机覆盖多种合法动作（攻击技能/打出行动牌/切人/调和），不刻意早退或投降
      const skills = nonEnd.filter((a) => a.kind === 'useSkill');
      const plays = nonEnd.filter((a) => a.kind === 'playCard');
      const roll = rng();
      let pool: LegalActionView[] = nonEnd;
      if (roll < 0.48 && skills.length > 0) pool = skills;
      else if (roll < 0.85 && plays.length > 0) pool = plays;
      const chosen = pool[Math.floor(rng() * pool.length)]!;
      return {
        method: 'action',
        chosenActionIndex: chosen.index,
        usedDice: chosen.autoSelectedDice,
      };
    }
  }
}

export interface SelfPlayMatchReport {
  matchId: string;
  seed: number;
  outcome: 'winner_0' | 'winner_1' | 'draw' | 'timeout' | 'error';
  winner: PlayerSide | null;
  rounds: number;
  steps: number;
  durationMs: number;
  reactionsCount: number;
  selectCardCount: number;
  forcedSwitchCount: number;
  playedCardDefIds: number[];
  errorMessage?: string;
}

/**
 * 执行一局完整无头合法随机自博弈（绝不调用 surrender，直至决出胜负或引擎自然终局）。
 */
export async function runHeadlessSelfPlayMatch(params: {
  matchId: string;
  decks: [DeckSpec, DeckSpec];
  seed: number;
  maxSteps?: number;
  alwaysOmni?: [boolean, boolean];
  catalog?: GitcgCatalog;
}): Promise<SelfPlayMatchReport> {
  const t0 = performance.now();
  const rng = createSeededRng(params.seed ^ 0x9e3779b9);
  const maxSteps = params.maxSteps ?? 900;
  let session: GitcgMatchSession | null = null;
  let steps = 0;
  let selectCardCount = 0;
  let chooseActiveCount = 0;
  let engineErr: Error | null = null;

  try {
    session = GitcgMatchSession.create({
      matchId: params.matchId,
      decks: params.decks,
      seed: params.seed,
      alwaysOmni: params.alwaysOmni,
      catalog: params.catalog,
      onError: (err) => {
        engineErr = err;
      },
    });

    while (!session.isEnded() && !engineErr && steps < maxSteps) {
      const p0 = session.getLegalActions(0);
      const p1 = session.getLegalActions(1);
      if (!p0 && !p1) {
        await Promise.race([
          session.waitForPrompt(0, 1500).catch(() => null),
          session.waitForPrompt(1, 1500).catch(() => null),
        ]);
        if (!session.isEnded() && !session.getLegalActions(0) && !session.getLegalActions(1)) {
          break;
        }
        continue;
      }

      for (const side of [0, 1] as const) {
        const prompt = session.getLegalActions(side);
        if (!prompt || session.isEnded()) continue;
        if (prompt.method === 'selectCard') selectCardCount += 1;
        if (prompt.method === 'chooseActive') chooseActiveCount += 1;
        const submission = pickRandomLegalSubmission(prompt, rng);
        const res = session.submitAction(side, {
          promptId: prompt.promptId,
          requestId: `sp-${params.matchId}-${steps}-${side}`,
          submission,
        });
        if (!res.ok) {
          throw new Error(`Submit rejected (${res.code}): ${res.message}`);
        }
        steps += 1;
      }
    }

    if (engineErr) {
      throw engineErr;
    }

    const st = session.getVisibleState(0);
    const events = session.eventsFor(0);
    const playedCardDefIds: number[] = [];
    let reactionsCount = 0;
    for (const ev of events) {
      if (ev.type === 'card_played' && typeof ev.data?.definitionId === 'number') {
        playedCardDefIds.push(ev.data.definitionId);
      }
      if ((ev.type === 'damage' || ev.type === 'aura_applied') && Number(ev.data?.reactionType ?? 0) > 0) {
        reactionsCount += 1;
      }
    }

    const ended = session.isEnded();
    const winner = session.getWinner();
    const outcome: SelfPlayMatchReport['outcome'] = !ended
      ? 'timeout'
      : winner === 0
        ? 'winner_0'
        : winner === 1
          ? 'winner_1'
          : 'draw';

    return {
      matchId: params.matchId,
      seed: params.seed,
      outcome,
      winner,
      rounds: st.roundNumber,
      steps,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      reactionsCount,
      selectCardCount,
      forcedSwitchCount: Math.max(0, chooseActiveCount - 2),
      playedCardDefIds,
    };
  } catch (err) {
    return {
      matchId: params.matchId,
      seed: params.seed,
      outcome: 'error',
      winner: null,
      rounds: session ? session.getVisibleState(0).roundNumber : 0,
      steps,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      reactionsCount: 0,
      selectCardCount,
      forcedSwitchCount: Math.max(0, chooseActiveCount - 2),
      playedCardDefIds: [],
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  } finally {
    session?.destroy();
  }
}
