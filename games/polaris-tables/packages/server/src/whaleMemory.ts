import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export type PolarisGameId = 'bluff' | 'swim' | 'pig' | 'bell' | 'splendor' | 'uno';

export const GAME_CN_NAME: Record<PolarisGameId, string> = {
  bluff: '吹牛扑克',
  swim: '游泳31',
  pig: '贪心猪',
  bell: '夜市抢铃',
  splendor: '璀璨宝石',
  uno: 'UNO 纸牌',
};

export interface GameRecord {
  games: number;
  wins: number;
  lastNotes: string[];
}

export interface PlayerCrossGameMemory {
  nickname: string;
  updatedAt: number;
  totalGames: number;
  gamesPlayed: Partial<Record<PolarisGameId, GameRecord>>;
  /** Cross-game behavioral profile & strategic prediction synthesized by DeepSeek */
  crossGameProfile: string;
  /** Short tactical trait tags */
  traits: string[];
  /** Memorable moments across all games */
  recentHighlights: string[];
}

interface MemoryStore {
  version: 1;
  players: Record<string, PlayerCrossGameMemory>;
}

export interface MemoryLlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

const DEFAULT_STORE_PATH =
  process.env.POLARIS_WHALE_MEMORY_PATH?.trim() ||
  path.join(os.homedir(), '.polaris-whale-memory', 'players.json');

function normKey(nickname: string): string {
  return nickname.trim().toLowerCase();
}

function readStore(storePath = DEFAULT_STORE_PATH): MemoryStore {
  try {
    if (!fs.existsSync(storePath)) return { version: 1, players: {} };
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw) as MemoryStore;
    if (parsed && typeof parsed === 'object' && parsed.players) return parsed;
  } catch {
    // ignore corrupt/empty
  }
  return { version: 1, players: {} };
}

function writeStoreAtomic(store: MemoryStore, storePath = DEFAULT_STORE_PATH): void {
  const dir = path.dirname(storePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, storePath);
}

/**
 * Reads persistent cross-game memory for the given opponent nicknames and formats
 * a compact tactical briefing for DeepSeek's decision & banter prompt (<1ms local read).
 */
export function buildCrossGameMemoryPrompt(
  nicknames: string[],
  currentGame: PolarisGameId,
  storePath = DEFAULT_STORE_PATH
): string {
  const store = readStore(storePath);
  const lines: string[] = [];

  for (const nick of nicknames) {
    const key = normKey(nick);
    if (!key) continue;
    const mem = store.players[key];
    if (!mem || mem.totalGames <= 0) continue;

    const curRec = mem.gamesPlayed[currentGame];
    const otherGames = (Object.entries(mem.gamesPlayed) as [PolarisGameId, GameRecord][])
      .filter(([gid, rec]) => gid !== currentGame && rec && rec.games > 0)
      .map(([gid, rec]) => `${GAME_CN_NAME[gid]}${rec.games}局${rec.wins}胜`)
      .join('、');

    const parts: string[] = [`- ${mem.nickname}（共交手${mem.totalGames}局`];
    if (curRec && curRec.games > 0) {
      parts[0] += `，本游戏${curRec.games}局${curRec.wins}胜`;
    } else {
      parts[0] += '，本游戏首次交手';
    }
    if (otherGames) {
      parts[0] += `；其他游戏：${otherGames}`;
    }
    parts[0] += '）：';

    if (mem.traits.length > 0) {
      parts.push(`标签[${mem.traits.slice(0, 4).join('/')}]`);
    }
    if (mem.crossGameProfile) {
      parts.push(mem.crossGameProfile);
    }
    if (curRec?.lastNotes?.length) {
      parts.push(`本游戏近况：${curRec.lastNotes[curRec.lastNotes.length - 1]}`);
    } else if (mem.recentHighlights.length > 0) {
      parts.push(`名场面：${mem.recentHighlights[mem.recentHighlights.length - 1]}`);
    }

    lines.push(parts.join(' '));
  }

  if (lines.length === 0) return '';

  return [
    `【跨游戏老牌友持久记忆（当前：${GAME_CN_NAME[currentGame]}）】`,
    ...lines,
    '提示：你可以根据老牌友在其他游戏里暴露出的风险偏好与打法习惯（如激进贪心、稳健憋大招、爱偷鸡/卡位），预判他在本局是否会采取相似策略并提前应对；吐槽时偶尔可顺嘴提一句老习惯，但别每句都提。',
  ].join('\n');
}

export interface MatchParticipantSummary {
  nickname: string;
  won: boolean;
  statsLine: string;
}

/**
 * Persists match stats and asynchronously invokes DeepSeek to distill
 * cross-game player strategy profiles & cross-game behavioral predictions.
 */
export async function recordMatchAndDistill(
  llm: MemoryLlmConfig | null,
  input: {
    game: PolarisGameId;
    participants: MatchParticipantSummary[];
    publicLog: string[];
  },
  storePath = DEFAULT_STORE_PATH
): Promise<void> {
  if (input.participants.length === 0) return;

  // 1. Immediately persist deterministic game/win counts so memory never drops
  const now = Date.now();
  const baseStore = readStore(storePath);
  for (const p of input.participants) {
    const key = normKey(p.nickname);
    if (!key) continue;
    const cur = baseStore.players[key] ?? {
      nickname: p.nickname.trim(),
      updatedAt: now,
      totalGames: 0,
      gamesPlayed: {},
      crossGameProfile: '',
      traits: [],
      recentHighlights: [],
    };
    cur.nickname = p.nickname.trim();
    cur.updatedAt = now;
    cur.totalGames += 1;
    const gRec = cur.gamesPlayed[input.game] ?? { games: 0, wins: 0, lastNotes: [] };
    gRec.games += 1;
    if (p.won) gRec.wins += 1;
    cur.gamesPlayed[input.game] = gRec;
    baseStore.players[key] = cur;
  }
  writeStoreAtomic(baseStore, storePath);

  // 2. If LLM is available, synthesize cross-game profile & strategy prediction
  if (!llm) return;

  const gameName = GAME_CN_NAME[input.game];
  const logSlice = input.publicLog.slice(-18).join('\n');

  for (const p of input.participants) {
    const key = normKey(p.nickname);
    if (!key) continue;
    const existing = readStore(storePath).players[key];
    if (!existing) continue;

    const prevSummary = existing.crossGameProfile
      ? `旧跨游戏画像：${existing.crossGameProfile}；旧标签：${existing.traits.join('/') || '无'}`
      : '尚无旧画像（首次建档）';

    const prompt = [
      `你是桌游大厅的跨游戏策略分析师，刚结束一局《${gameName}》。`,
      `请分析玩家「${p.nickname}」的打法风格，并更新他的跨游戏持久画像（用于吹牛扑克、游泳31、贪心猪、夜市抢铃、璀璨宝石的后续对局决策）。`,
      prevSummary,
      `本局结果：${p.nickname} ${p.won ? '获胜' : '落败'}（${p.statsLine}）`,
      logSlice ? `本局公开记录：\n${logSlice}` : '',
      '',
      '严格输出 JSON：',
      '{',
      '  "gameNote": "25字以内，总结他在本局的核心打法",',
      '  "crossGameProfile": "45-85字，综合所有游戏提炼他的性格/风险偏好，并推测他在其他游戏里大概率会采用什么相似策略以及该如何针对他",',
      '  "traits": ["2到4个简短标签，如：激进赌徒、稳健发育、爱抢先手、容易上头"],',
      '  "highlight": "可选，28字以内的本局名场面或空字符串"',
      '}',
    ]
      .filter(Boolean)
      .join('\n');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(`${llm.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${llm.apiKey}`,
        },
        body: JSON.stringify({
          model: llm.model,
          messages: [{ role: 'user', content: prompt }],
          response_format: { type: 'json_object' },
          temperature: 0.4,
          max_tokens: 240,
        }),
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = json.choices?.[0]?.message?.content;
      if (!text) continue;
      const match = text.match(/\{[\s\S]*\}/);
      const data = JSON.parse(match ? match[0] : text) as Record<string, unknown>;

      // Reload latest store before merging to avoid clobbering concurrent writes from other games
      const latest = readStore(storePath);
      const target = latest.players[key];
      if (!target) continue;

      const gameNote = typeof data.gameNote === 'string' ? data.gameNote.trim().slice(0, 45) : '';
      const profile =
        typeof data.crossGameProfile === 'string' ? data.crossGameProfile.trim().slice(0, 120) : '';
      const traits = Array.isArray(data.traits)
        ? data.traits
            .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().slice(0, 12))
            .slice(0, 4)
        : [];
      const highlight = typeof data.highlight === 'string' ? data.highlight.trim().slice(0, 40) : '';

      const gRec = target.gamesPlayed[input.game] ?? { games: 1, wins: p.won ? 1 : 0, lastNotes: [] };
      if (gameNote) {
        gRec.lastNotes = [...gRec.lastNotes.slice(-2), gameNote];
      }
      target.gamesPlayed[input.game] = gRec;
      if (profile) target.crossGameProfile = profile;
      if (traits.length > 0) target.traits = traits;
      if (highlight) {
        target.recentHighlights = [...target.recentHighlights.slice(-6), `[${gameName}] ${highlight}`];
      }
      target.updatedAt = Date.now();

      writeStoreAtomic(latest, storePath);
    } catch {
      // Non-fatal: deterministic stats already saved
    } finally {
      clearTimeout(timer);
    }
  }
}
