/**
 * 「AI 大模型」电脑玩家（DeepSeek，OpenAI 兼容接口）。
 *
 * 分工：前瞻搜索当计算器，算出几个候选操作和模拟结果；大模型只负责从候选里挑一个、
 * 以及按人设说话。送给模型的只有这个玩家自己视图里的信息。
 * 模型出错、超时或回复不合法时返回 null，调用方退回「高手」打法。
 */
import { cleanLine, WHALE_VOICE } from './persona.js';
import type { Candidate } from './adapters.js';
import type { LlmConfig } from './config.js';

export interface LlmPick {
  index: number;
  say?: string;
}

/** 可能泄露自己手牌的说法 */
const LEAKY = /我手里|手上有|手里有|我的牌是|我有[0-9AKQJ]|红心|黑桃|方块|梅花|♠|♥|♦|♣/;
/** 出手前的发言不能预告自己这一步要做什么 */
const ANNOUNCES = /全换|换一张|我换|我敲|敲门|我过|收手|再掷|我掷|继续掷/;

export function buildPickPrompt(input: {
  rules: string;
  situation: string;
  memoryPrompt?: string;
  history: string[];
  candidates: Candidate[];
  recentLines: string[];
}): { system: string; user: string } {
  const lines: string[] = [input.situation];
  if (input.memoryPrompt) lines.push(input.memoryPrompt);
  if (input.history.length) {
    lines.push('最近的公开记录（从旧到新）：');
    for (const h of input.history.slice(-14)) lines.push(`- ${h}`);
  }
  lines.push('');
  lines.push('你的计算器把每个候选操作都模拟了很多遍：');
  input.candidates.forEach((c, i) => lines.push(`${i + 1}) ${c.label}（${c.metric}）`));
  lines.push(
    '请从中选一个：一般选计算器最推荐的（第 1 个），差距很小时可以按你的判断挑。' +
      '输出 {"choice": 编号, "say": "可选，一句 8–24 字的牌桌发言"}。' +
      'say 大约三次说一次；会被所有人看到，绝不能透露你的手牌或真实打算，也不要预告或描述你这一步要做的操作，只评论局面和对手。',
  );
  if (input.recentLines.length) lines.push(`你最近说过（不要重复句式）：${input.recentLines.slice(-5).map((l) => `「${l}」`).join(' ')}`);
  return { system: `${WHALE_VOICE}\n\n【接入方规定】\n${input.rules}`, user: lines.join('\n') };
}

export function parsePick(text: string, count: number): LlmPick | null {
  try {
    const match = text.match(/\{[\s\S]*\}/);
    const data = JSON.parse(match ? match[0] : text) as Record<string, unknown>;
    const index = Number(data.choice) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= count) return null;
    let say = cleanLine(data.say) ?? undefined;
    if (say && (LEAKY.test(say) || ANNOUNCES.test(say))) say = undefined;
    return { index, say };
  } catch {
    return null;
  }
}

async function chat(
  config: LlmConfig,
  messages: { role: string; content: string }[],
  opts: { json: boolean; temperature: number; maxTokens: number; timeoutMs: number },
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, opts.timeoutMs));
  try {
    const response = await fetchImpl(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        messages,
        ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
        temperature: opts.temperature,
        max_tokens: opts.maxTokens,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn(`[AI 玩家] 模型接口返回 ${response.status}`);
      return null;
    }
    const json = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    return json.choices?.[0]?.message?.content ?? null;
  } catch (error) {
    const aborted = (error as Error)?.name === 'AbortError';
    console.warn(`[AI 玩家] ${aborted ? '模型思考超时' : `调用失败：${(error as Error)?.message}`}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function askPick(
  config: LlmConfig,
  input: Parameters<typeof buildPickPrompt>[0],
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<LlmPick | null> {
  const prompt = buildPickPrompt(input);
  const text = await chat(
    config,
    [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ],
    { json: true, temperature: 0.6, maxTokens: 120, timeoutMs },
    fetchImpl,
  );
  return text ? parsePick(text, input.candidates.length) : null;
}

/** 牌桌上发生了值得吐槽的事 / 有人对她说话：按人设说一句 */
export async function askQuip(
  config: LlmConfig,
  situation: string,
  recentLines: string[],
  timeoutMs = 6000,
  fetchImpl: typeof fetch = fetch,
  memoryPrompt?: string,
): Promise<string | null> {
  const user = [
    `现场：${situation}`,
    memoryPrompt ?? "",
    recentLines.length ? `你最近说过（不要重复）：${recentLines.slice(-5).map((l) => `「${l}」`).join(' ')}` : '',
    '按人设顺嘴吐槽或嘲讽一句（4–18 字，只输出这句话本身）。有老牌友记忆时可以自然地揭老底或带一句跨游戏老习惯，别透露你自己的手牌或打算。',
  ]
    .filter(Boolean)
    .join('\n');
  const text = await chat(
    config,
    [
      { role: 'system', content: WHALE_VOICE },
      { role: 'user', content: user },
    ],
    { json: false, temperature: 1.05, maxTokens: 60, timeoutMs },
    fetchImpl,
  );
  const line = cleanLine(text);
  return line && !LEAKY.test(line) ? line : null;
}
