/**
 * 「AI 大模型」电脑玩家：把机器人自己那份视图（只含公开信息 + 自己的手牌）
 * 整理成文字交给 DeepSeek，让模型给出出牌 / 揭牌决定。
 *
 * 公平性：送给模型的内容和真人玩家在屏幕上能看到、能记住的完全一样——
 * 自己的手牌、公开宣称、牌堆张数、每人剩余张数、揭牌时亮出的牌，
 * 以及从这些公开信息里统计出来的「每个人的出牌习惯」。绝不包含别人的手牌。
 *
 * 模型出错、超时或给出非法操作时返回 null，由调用方退回「高手」规则打法。
 */

import { cleanLine, WHALE_VOICE } from './persona.js';
import { buildCrossGameMemoryPrompt } from './whaleMemory.js';
import {
  assessClaim,
  decideBotAction,
  lieRateOf,
  RANKS,
  type BotAction,
  type BotMemory,
  type Card,
  type GameConfig,
  type GameView,
  type PlayContext,
  type Rank,
  type SearchCandidate,
} from '@bluff-cards/shared';

export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface LlmDecisionInput {
  view: GameView & { config: GameConfig };
  memory: BotMemory;
  /** 最近的公开记录（已经是给人看的中文句子） */
  history: string[];
  nameOf: (playerId: string | null | undefined) => string;
  /** 这个 AI 玩家最近说过的话（避免重复句式） */
  recentLines?: string[];
  /** 她自己的揭牌战绩（同一个房间内跨局累计），用来「长记性」 */
  record?: ChallengeRecord;
  /** 计算器（前瞻搜索）给出的候选操作和模拟胜率；有它时让她从里面挑 */
  options?: SearchCandidate[];
  /** 牌桌上的公开统计（本回合各点数已宣称多少、全场一共有多少等），方便她结合牌局说话 */
  tableFacts?: string[];
}

/** AI 玩家的揭牌战绩 */
export interface ChallengeRecord {
  made: number;
  right: number;
  wrong: number;
  /** 因揭错一共收进手里的牌 */
  collectedByMistakes: number;
  /** 最近几次揭错的复盘（给她自己看） */
  lessons: string[];
}

export function createChallengeRecord(): ChallengeRecord {
  return { made: 0, right: 0, wrong: 0, collectedByMistakes: 0, lessons: [] };
}

function recordBlock(record: ChallengeRecord | undefined): string[] {
  if (!record || record.made === 0) return ['你的揭牌战绩：还没有揭过牌。'];
  const out = [
    `你的揭牌战绩（这个房间里累计）：揭了 ${record.made} 次，揭对 ${record.right} 次，揭错 ${record.wrong} 次；因为揭错一共收进手里 ${record.collectedByMistakes} 张牌。`,
  ];
  if (record.lessons.length > 0) out.push(`最近揭错的教训：${record.lessons.slice(-3).join('；')}`);
  if (record.made >= 3 && record.wrong / record.made > 0.45) {
    out.push('你揭错得太多了，大家都在看你笑话：接下来除非记牌证据很硬（说谎概率明显高于一半），否则别揭。');
  }
  return out;
}

export type LlmDecision = BotAction & { say?: string; reason?: string };

/** 可能泄露自己牌面的说法 */
const LEAKY = /万能|大王|小王|王牌|真牌|假牌|假的|真的|我手里|手上有|手里有|掺|混了|充数|冒充/;

const SUIT: Record<Card['suit'], string> = { spade: '♠', heart: '♥', club: '♣', diamond: '♦', joker: '' };

function cardLabel(card: Card): string {
  if (card.kind === 'small') return '小王(万能)';
  if (card.kind === 'big') return '大王(万能)';
  return `${card.rank}${SUIT[card.suit]}`;
}

const GAME_RULES = `你正以玩家身份坐在一张「吹牛扑克」牌桌上，目标是赢。规则：
1. 每一回合由起手玩家选定一个点数（宣称），之后本回合所有人出牌都只能宣称这个点数。
2. 出牌时把任意张手牌背面朝下打出，并宣称「这些都是 X」。可以说真话，也可以掺假牌或全是假牌。大小王是万能牌，算作任何点数。
3. 揭牌是抢答制：有人出牌后，其他任何人都可以抢先揭牌；出牌者的下家如果直接跟牌，就等于认了上一手，上一手永远不能再揭。
4. 揭牌时只要有一张不符合宣称就算说谎：说谎者收走整个牌堆，揭牌者起手新回合；如果没说谎，揭牌者收走整个牌堆，出牌者起手新回合。
5. 先把手牌出完、且最后一手没被揭穿的人获胜。对手打出最后的牌时如果不揭，他就直接赢了。
6. 跟牌时可以选择「不出」（起手不能不出）。如果除了最后出牌的那个人以外所有人都不出，牌堆里的牌全部进入弃牌堆、不再参与本局，由最后出牌的人重新起手。
   注意：不出等于帮上家把他打出的牌（可能是假牌）直接扔掉，他离赢更近了，还能重新起手；只有手里确实没有能支撑宣称的牌、又不想冒险撒谎时才考虑不出。
策略提示：
- 揭错要收走整个牌堆，所以一般只有说谎概率明显偏高（约 45% 以上）时才值得揭；牌堆越大越要谨慎；对手只剩很少的牌、或马上要出完时要更积极。
- 不要用「他可能心态变了」「感觉他在虚张声势」这种没有证据的理由去揭；以记牌、概率和他的历史习惯为准。
- 你会看到自己过去的揭牌战绩和教训，要从中吸取经验：揭错多了就收敛一点。
- 出牌时尽量用真牌，必要时掺少量假牌；起手撒谎被揭会丢掉起手权，代价较大。
- 观察每个人的习惯（有人爱在起手时大把撒谎，之后再整把跟真牌；有人只在跟牌时撒谎），据此判断。
- 只有标着「万能」的大小王才是万能牌，其他牌只算它自己的点数。
你只能依据给出的公开信息推理。只输出一个 JSON 对象，不要输出其他文字。`;

const SYSTEM_PROMPT = `${WHALE_VOICE}\n\n【接入方规定】\n${GAME_RULES}`;

function recentBlock(lines: string[] | undefined): string {
  return lines && lines.length > 0 ? `你最近说过（不要重复句式和比喻）：${lines.slice(-5).map((l) => `「${l}」`).join(' ')}` : '';
}

const CTX_LABEL: Record<PlayContext, string> = { start: '起手', follow: '跟牌', repeat: '同回合再跟' };

function habitLine(memory: BotMemory, playerId: string): string {
  const profile = memory.profiles[playerId];
  if (!profile || profile.all.lies + profile.all.truths < 0.5) return '还没有被揭过牌，习惯未知';
  const parts: string[] = [];
  for (const [key, stat] of Object.entries(profile.buckets)) {
    const n = stat.lies + stat.truths;
    if (n < 0.5) continue;
    const [ctx, count] = key.split(':') as [PlayContext, string];
    parts.push(`${CTX_LABEL[ctx]}打${count === '3' ? '3张以上' : `${count}张`}：假${stat.lies.toFixed(1)}次/真${stat.truths.toFixed(1)}次`);
  }
  return parts.join('；') || '样本很少';
}

export function buildLlmPrompt(input: LlmDecisionInput): string {
  const { view, memory, history, nameOf } = input;
  const hand = view.yourHand;
  const lines: string[] = [];
  lines.push(`你是「${nameOf(view.youId)}」。`);
  lines.push(`你的手牌共 ${hand.length} 张（编号: 牌面）：${hand.map((c, i) => `${i + 1}:${cardLabel(c)}`).join(' ')}`);
  const counts = new Map<string, number>();
  for (const card of hand) {
    const key = card.kind === 'normal' ? card.rank! : '王';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  lines.push(`按点数汇总：${[...counts].map(([k, n]) => `${k}×${n}`).join(' ')}`);
  lines.push('其他玩家（按出牌顺序）：');
  for (const id of view.order) {
    if (id === view.youId) continue;
    const p = view.players.find((x) => x.id === id);
    if (!p) continue;
    lines.push(`- ${p.nickname}：剩 ${p.cardCount} 张。习惯：${habitLine(memory, id)}`);
  }
  lines.push(`桌上牌堆共 ${view.pileCount} 张。`);
  const crossMem = buildCrossGameMemoryPrompt(view.players.filter((x) => x.id !== view.youId).map((x) => x.nickname), 'bluff');
  if (crossMem) lines.push(crossMem);
  if (view.roundClaim) {
    lines.push(`本回合宣称点数：${view.roundClaim}（由 ${nameOf(view.roundStarterId)} 起手定下，本回合已出 ${view.roundPlayCount} 手）。`);
  } else {
    lines.push('本回合还没有人出牌。');
  }
  if (history.length > 0) {
    lines.push('最近的公开记录（从旧到新，本局）：');
    for (const item of history.slice(-20)) lines.push(`- ${item}`);
  }
  if (input.tableFacts && input.tableFacts.length > 0) {
    lines.push('牌桌公开统计：');
    for (const fact of input.tableFacts) lines.push(`- ${fact}`);
  }
  // 只有她自己知道的记忆（可以用来推理，但绝不能说出来）
  const privateNotes: string[] = [];
  if (memory.pileMine.length > 0) privateNotes.push(`当前牌堆里有你自己放进去的 ${memory.pileMine.length} 张：${memory.pileMine.join(' ')}`);
  for (const [id, list] of Object.entries(memory.known)) {
    if (list.length > 0) privateNotes.push(`你确定 ${nameOf(id)} 手里有：${list.join(' ')}（他收牌时你看见的）`);
  }
  if (memory.burnedMine.length > 0) privateNotes.push(`进了弃牌堆的牌里有你的 ${memory.burnedMine.length} 张`);
  if (privateNotes.length > 0) {
    lines.push('你的私人记忆（只能用来推理，绝不能说出口）：');
    for (const note of privateNotes) lines.push(`- ${note}`);
  }

  const enabled = (view.config.enabledRanks ?? RANKS) as readonly Rank[];
  const claim = view.lastClaim;
  if (view.canChallenge && claim) {
    const assess = assessClaim(view, memory, claim.playerId, claim.rank, claim.count, 'hard');
    const claimer = view.players.find((p) => p.id === claim.playerId);
    const ctx = memory.pending?.playerId === claim.playerId ? memory.pending.ctx : 'follow';
    lines.push('');
    lines.push(`待决定：${nameOf(claim.playerId)} 刚刚宣称打出了 ${claim.count} 张 ${claim.rank}，他现在还剩 ${claimer?.cardCount ?? '?'} 张。`);
    lines.push(
      assess.certain
        ? '记牌结论：场上剩余能支撑这个宣称的牌已经不够，他一定在说谎。'
        : `记牌 + 概率模型估计他说谎的概率约 ${Math.round(assess.pLie * 100)}%；按他的习惯，「${CTX_LABEL[ctx]}」时的说谎率约 ${Math.round(lieRateOf(memory, claim.playerId, ctx, claim.count) * 100)}%。`,
    );
    // 告诉她这些数字有多少证据支撑：没见过他被揭时，只是按电脑对局调出来的默认值
    const profile = memory.profiles[claim.playerId];
    const seen = profile ? profile.all.lies + profile.all.truths : 0;
    lines.push(
      seen < 1
        ? `注意：还没见过 ${nameOf(claim.playerId)} 被揭牌，上面的说谎率只是默认估计（偏向会撒谎的电脑玩家），对真人可能偏高，别全信。`
        : `这些习惯数据来自 ${nameOf(claim.playerId)} 过去被揭 / 被复盘的约 ${Math.round(seen)} 次出牌${seen < 4 ? '，样本还很少，参考价值有限' : ''}。`,
    );
    // 自己手里的证据：我拿着的同点数 / 万能牌越多，他手里能有的就越少
    const mineSupport = view.yourHand.filter((c) => c.kind !== 'normal' || c.rank === claim.rank).length;
    lines.push(`你自己手里能算作 ${claim.rank} 的牌（含万能牌）有 ${mineSupport} 张。`);
    // 揭牌的代价与收益
    lines.push(
      `揭牌的代价：如果他是真的，你要把桌上全部 ${view.pileCount} 张牌收进手里（你现在 ${view.yourHand.length} 张）；如果他在撒谎，这 ${view.pileCount} 张归他，你拿到下一回合起手权。不揭则什么也不损失。`,
    );
    // 规则高手（纯计算）在同一局面下会怎么做
    const expert = decideBotAction(view, structuredClone(memory), 'hard', () => 0.5);
    lines.push(`参考：纯靠记牌和概率计算的「高手」打法此刻会选择${expert?.type === 'challenge' ? '揭牌' : '不揭'}。`);
    lines.push(...recordBlock(input.record));
    if (view.isNextUp) {
      lines.push(
        `你是他的下家。你可以：challenge（抢先揭牌）；play（直接跟牌，必须宣称 ${view.roundClaim}，跟牌后这一手就不能再被揭了）；或 pass（不出，同样等于认了这一手）。`,
      );
      lines.push(`输出格式：{"action":"challenge"} 或 {"action":"play","cards":[手牌编号...],"claim":"${view.roundClaim}"} 或 {"action":"pass"}`);
    } else {
      lines.push('你不是他的下家。你可以：challenge（抢先揭牌），或 pass（不揭，等下家跟牌）。');
      lines.push('输出格式：{"action":"challenge"} 或 {"action":"pass"}');
    }
  } else {
    lines.push('');
    if (view.roundClaim) {
      lines.push(`轮到你跟牌：必须宣称 ${view.roundClaim}，打出至少 1 张；也可以选择不出（pass）。`);
      if (view.passedPlayerIds.length > 0) lines.push(`自上一手出牌以来已经不出的人：${view.passedPlayerIds.map(nameOf).join('、')}。`);
    } else {
      lines.push(`轮到你起手：选一个点数作为本回合宣称（可选：${enabled.join(' ')}），打出至少 1 张。`);
    }
    lines.push(
      view.canPass
        ? '输出格式：{"action":"play","cards":[手牌编号...],"claim":"点数"} 或 {"action":"pass"}'
        : '输出格式：{"action":"play","cards":[手牌编号...],"claim":"点数"}',
    );
  }
  if (input.options && input.options.length > 0) {
    lines.push('');
    lines.push('你的计算器把每个可选操作都在大量可能的局面里模拟打完，得到的胜率如下（越高越好）：');
    input.options.forEach((option, index) => {
      lines.push(`${index + 1}) ${option.label}（模拟胜率 ${Math.round(option.winRate * 100)}%）`);
    });
    lines.push(
      '请从上面选一个。一般选胜率最高的；胜率很接近时可以按你对玩家习惯和牌局的判断挑。' +
        '输出格式改为：{"choice": 编号}（忽略上面其他输出格式）。',
    );
  }
  lines.push(
    '附加字段："say": 你（鲸鱼娘）此刻在桌上说的一句话，最好 12–24 字、不超过 28 字，按人设说话，要结合刚发生的具体牌局（例如这一回合大家已经宣称了很多张某个点数，又有人跟这个点数，可以说「还敢出7？」这类话）。选择揭牌时 say 必填（揭牌前的一句狂话）；其他时候大约每两三次说一次。' +
      '注意：say 会被所有玩家看到，绝对不能透露你的手牌、出的是什么牌（包括万能牌/大小王）、是真是假或你的真实打算；只能评论局面和对手。"reason": 一句话说明你的真实理由（只有裁判看得到）。',
  );
  const recent = recentBlock(input.recentLines);
  if (recent) lines.push(recent);
  return lines.join('\n');
}

/** 把模型的 JSON 回复校验成合法操作；不合法返回 null */
export function parseLlmReply(
  text: string,
  view: GameView & { config: GameConfig },
  options?: SearchCandidate[],
): LlmDecision | null {
  let data: Record<string, unknown>;
  try {
    const match = text.match(/\{[\s\S]*\}/);
    data = JSON.parse(match ? match[0] : text) as Record<string, unknown>;
  } catch {
    return null;
  }
  // 出牌 / 不出时的发言如果像在自曝底牌，就不说了（宁可沉默）
  let say = cleanLine(data.say) ?? undefined;
  if (say && String(data.action ?? '').toLowerCase() !== 'challenge' && LEAKY.test(say)) say = undefined;
  const reason = typeof data.reason === 'string' ? data.reason.slice(0, 120) : undefined;
  if (options && options.length > 0 && data.choice !== undefined) {
    const option = options[Number(data.choice) - 1];
    if (!option) return null;
    if (option.action.type !== 'challenge' && say && LEAKY.test(say)) say = undefined;
    return { ...option.action, say, reason } as LlmDecision;
  }
  const action = String(data.action ?? '').toLowerCase();

  if (action === 'challenge') return view.canChallenge ? { type: 'challenge', say, reason } : null;
  if (action === 'pass') {
    if (view.canChallenge && !view.isNextUp) return { type: 'decline', say, reason };
    return view.canPass ? { type: 'pass', say, reason } : null;
  }
  if (action !== 'play' || !view.canPlay) return null;

  const hand = view.yourHand;
  const raw = Array.isArray(data.cards) ? data.cards : [];
  const indexes = [...new Set(raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n >= 1 && n <= hand.length))];
  if (indexes.length === 0) return null;
  const enabled = (view.config.enabledRanks ?? RANKS) as readonly string[];
  const claimed = String(data.claim ?? view.roundClaim ?? '').toUpperCase();
  const rank = view.roundClaim ?? (enabled.includes(claimed) ? (claimed as Rank) : null);
  if (!rank) return null;
  return { type: 'play', cardIds: indexes.map((i) => hand[i - 1]!.id), claimedRank: rank, say, reason };
}

/** 调用 DeepSeek（OpenAI 兼容接口）。超时 / 出错时返回 null。 */
export async function askLlm(
  config: LlmConfig,
  input: LlmDecisionInput,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<LlmDecision | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));
  try {
    const response = await fetchImpl(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildLlmPrompt(input) },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.5,
        max_tokens: 200,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn(`[AI 玩家] 模型接口返回 ${response.status}`);
      return null;
    }
    const json = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const content = json.choices?.[0]?.message?.content ?? '';
    return parseLlmReply(content, input.view, input.options);
  } catch (error) {
    const aborted = (error as Error)?.name === 'AbortError';
    console.warn(`[AI 玩家] ${aborted ? '模型思考超时' : `调用失败：${(error as Error)?.message}`}，改用规则打法`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 牌桌上发生了值得吐槽的事（揭牌、终局等）：让鲸鱼娘按人设说一句话。
 * 失败返回 null（安静就好）。
 */
export async function askQuip(
  config: LlmConfig,
  situation: string,
  recentLines: string[],
  timeoutMs = 6000,
  fetchImpl: typeof fetch = fetch,
  memoryPrompt?: string,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const user = [
      `牌桌上刚刚发生：${situation}`,
      recentBlock(recentLines),
      '请按人设说一句话（最好 12–24 字，不超过 28 字），只输出这句话本身。有老牌友记忆时可以顺嘴揭老底或带一句跨游戏老习惯，不要引号、不要解释。不要透露你自己的手牌或打算。',
    ]
      .filter(Boolean)
      .join('\n');
    const response = await fetchImpl(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: WHALE_VOICE },
          { role: 'user', content: user },
        ],
        temperature: 1.1,
        max_tokens: 60,
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    return cleanLine(json.choices?.[0]?.message?.content);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
