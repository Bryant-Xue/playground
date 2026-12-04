import { describe, expect, it } from 'vitest';
import {
  buildView,
  createBotMemory,
  createGame,
  createSeededRng,
  DEFAULT_GAME_CONFIG,
  playCards,
  type GameState,
} from '@bluff-cards/shared';
import { askLlm, askQuip, buildLlmPrompt, parseLlmReply } from '../src/llm.js';

function setup() {
  const created = createGame({
    players: [
      { id: 'a', nickname: '甲' },
      { id: 'b', nickname: '乙' },
      { id: 'c', nickname: '丙' },
    ],
    config: { ...DEFAULT_GAME_CONFIG, deckCount: 1 },
    rng: createSeededRng(11),
    now: 0,
    fixedSeats: true,
  });
  if (!created.ok) throw new Error('开局失败');
  const state: GameState = { ...created.state, currentPlayerId: 'a' };
  const first = state.hands.a![0]!;
  const played = playCards(state, 'a', [first.id], first.rank!, 1);
  if (!played.ok) throw new Error(played.error.message);
  const nameOf = (id: string | null | undefined) => ({ a: '甲', b: '乙', c: '丙' })[id as 'a'] ?? '某人';
  return { state, played: played.state, nameOf };
}

describe('AI 大模型玩家', () => {
  it('提示词只包含自己的手牌，不泄露别人的手牌', () => {
    const { played, nameOf } = setup();
    const view = { ...buildView(played, 'b', 2), config: played.config };
    const prompt = buildLlmPrompt({ view, memory: createBotMemory(), history: ['甲 宣称打出 1 张 3'], nameOf });
    expect(prompt).toContain('你是「乙」');
    expect(prompt).toContain('你是他的下家');
    // 别人的牌 id 一个都不能出现
    for (const card of [...played.hands.a!, ...played.hands.c!]) expect(prompt).not.toContain(card.id);
    expect(prompt).toContain(`剩 ${played.hands.c!.length} 张`);
  });

  it('校验模型回复：合法的跟牌 / 揭牌被接受，越权操作被拒绝', () => {
    const { played } = setup();
    const next = { ...buildView(played, 'b', 2), config: played.config };
    const other = { ...buildView(played, 'c', 2), config: played.config };
    const claim = played.round!.claim;

    expect(parseLlmReply('{"action":"challenge","say":"牌堆才两张，揭了也不心疼。"}', next)).toMatchObject({
      type: 'challenge',
      say: '牌堆才两张，揭了也不心疼。',
    });
    // 出牌时的发言如果在自曝底牌就被吞掉
    expect(parseLlmReply(`{"action":"play","cards":[1],"claim":"${claim}","say":"万能牌当${claim}，凑个热闹。"}`, next)?.say).toBeUndefined();
    expect(parseLlmReply(`{"action":"play","cards":[1],"claim":"${claim}","say":"这把稳了，谁掀谁后悔。"}`, next)?.say).toBe('这把稳了，谁掀谁后悔。');
    // 说话内容会被清理成单行并限制长度
    const long = parseLlmReply(`{"action":"challenge","say":"${'很'.repeat(80)}\\n第二行"}`, next);
    expect(long?.say?.length).toBeLessThanOrEqual(32);
    const follow = parseLlmReply(`{"action":"play","cards":[1,2],"claim":"${claim}"}`, next);
    expect(follow).toMatchObject({ type: 'play', claimedRank: claim });
    expect(follow?.type === 'play' && follow.cardIds).toEqual([next.yourHand[0]!.id, next.yourHand[1]!.id]);
    // 跟牌时宣称点数以回合宣称为准（模型乱写也不会改口）
    expect(parseLlmReply('{"action":"play","cards":[1],"claim":"Z"}', next)).toMatchObject({ claimedRank: claim });
    // 不是下家不能出牌；编号越界、空出牌、乱码都无效
    expect(parseLlmReply('{"action":"play","cards":[1]}', other)).toBeNull();
    expect(parseLlmReply('{"action":"play","cards":[999]}', next)).toBeNull();
    expect(parseLlmReply('{"action":"play","cards":[]}', next)).toBeNull();
    expect(parseLlmReply('不知道', next)).toBeNull();
    expect(parseLlmReply('{"action":"pass"}', other)).toMatchObject({ type: 'decline' });
    // 有计算器候选时按编号选
    const options = [
      { action: { type: 'challenge' as const }, label: '揭牌', winRate: 0.6, samples: 10 },
      { action: { type: 'pass' as const }, label: '不出', winRate: 0.4, samples: 10 },
    ];
    expect(parseLlmReply('{"choice":2,"say":"懒得跟，过。"}', next, options)).toMatchObject({ type: 'pass', say: '懒得跟，过。' });
    expect(parseLlmReply('{"choice":9}', next, options)).toBeNull();
    expect(parseLlmReply('{"action":"pass"}', next)).toMatchObject({ type: 'pass' }); // 下家可以不出
  });

  it('接口出错或超时时返回 null，由规则打法兜底', async () => {
    const { played, nameOf } = setup();
    const view = { ...buildView(played, 'b', 2), config: played.config };
    const input = { view, memory: createBotMemory(), history: [], nameOf };
    const cfg = { apiKey: 'test', baseUrl: 'http://example.invalid', model: 'x' };
    const failing = (async () => new Response('err', { status: 500 })) as typeof fetch;
    expect(await askLlm(cfg, input, 1000, failing)).toBeNull();
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      })) as typeof fetch;
    expect(await askLlm(cfg, input, 600, hanging)).toBeNull();
    const good = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"action":"challenge","reason":"不信"}' } }] }))) as typeof fetch;
    expect(await askLlm(cfg, input, 1000, good)).toMatchObject({ type: 'challenge', reason: '不信' });
  });

  // 真实调用 DeepSeek：只有设置了 DEEPSEEK_API_KEY 时才跑
  it.runIf(process.env.DEEPSEEK_API_KEY)('真实模型能给出合法决定', async () => {
    const { state, played, nameOf } = setup();
    const cfg = {
      apiKey: process.env.DEEPSEEK_API_KEY!,
      baseUrl: process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com',
      model: process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
    };
    const turnView = { ...buildView(state, 'a', 0), config: state.config };
    const started = Date.now();
    const turn = await askLlm(cfg, { view: turnView, memory: createBotMemory(), history: [], nameOf }, 25_000);
    console.log('起手决定', turn, `${Date.now() - started}ms`);
    expect(turn?.type).toBe('play');

    const nextView = { ...buildView(played, 'b', 2), config: played.config };
    const t2 = Date.now();
    const reply = await askLlm(cfg, { view: nextView, memory: createBotMemory(), history: ['甲 宣称打出 1 张'], nameOf }, 25_000);
    console.log('下家决定', reply, `${Date.now() - t2}ms`);
    expect(['play', 'challenge']).toContain(reply?.type);

    const lines: string[] = [];
    for (const situation of ['乙 揭了 甲 宣称的 3 张 K，结果是在撒谎，甲 收走了 9 张牌。', '这局你赢了，手牌出完了。']) {
      const line = await askQuip(cfg, situation, lines, 15_000);
      console.log('鲸鱼娘：', line);
      expect(line).toBeTruthy();
      lines.push(line!);
    }
  }, 60_000);
});
