/**
 * 七圣召唤单人 PvE 闯关与自由练习共享协议类型（纯可序列化 JSON 契约）。
 */
import type { DeckSpec, PlayerSide } from './protocol.js';

export type PveMode = 'campaign' | 'practice';

export type AiDifficulty = 'novice' | 'normal' | 'hard' | 'master';

export type AiPersonality =
  | 'aggressive'
  | 'defensive'
  | 'control'
  | 'summon'
  | 'reaction'
  | 'tempo';

export const AI_DIFFICULTY_LABELS: Record<AiDifficulty, { label: string; desc: string }> = {
  novice: { label: '见习牌手', desc: '基础规则稳健决策，容错率较高，适合熟悉机制' },
  normal: { label: '常规对手', desc: '均衡利用元素骰与反应配合，攻守兼备' },
  hard: { label: '高阶战术', desc: '注重先手权、爆裂反应链与跨回合规划' },
  master: { label: '冠军试炼', desc: '强力牌组 + 高深度推理策略，容错极低' },
};

export const AI_PERSONALITY_LABELS: Record<AiPersonality, { label: string; desc: string }> = {
  aggressive: { label: '进攻速攻', desc: '优先集火压低血线并争取单回合击倒' },
  defensive: { label: '护盾续航', desc: '重视护盾、治疗与角色存活换血' },
  control: { label: '控场运营', desc: '擅长冻结、场地支援积累与资源压制' },
  summon: { label: '召唤体系', desc: '优先部署高收益召唤物并在结束阶段触发连锁' },
  reaction: { label: '元素反应', desc: '积极切换角色挂元素并最大化反应爆发' },
  tempo: { label: '速切节奏', desc: '善用快速行动与支援过牌抢占回合先手' },
};

export interface PveStarCriterion {
  star: 1 | 2 | 3;
  kind: 'win' | 'maxRounds' | 'maxLostChars' | 'minReactions';
  threshold: number;
  label: string;
}

export interface PveStagePublicInfo {
  id: string;
  chapter: 1 | 2 | 3;
  chapterTitle: string;
  orderInChapter: number;
  name: string;
  enemyName: string;
  description: string;
  difficulty: AiDifficulty;
  personality: AiPersonality;
  modelTier: 'flash' | 'pro';
  thinkingEnabled: boolean;
  unlockAfterStageId: string | null;
  enemyCharacters: number[];
  enemyCharacterNames: string[];
  starCriteria: PveStarCriterion[];
}

export interface PvePracticeEnemyPreset {
  id: string;
  name: string;
  description: string;
  sourceStageId?: string;
  deck: DeckSpec;
  characterNames: string[];
  recommendedPersonality: AiPersonality;
}

export interface PveTacticalNote {
  seq: number;
  source: 'deepseek' | 'heuristic' | 'fast';
  actionLabel: string;
  /** 仅面向玩家的脱敏简短战术说明，绝不包含 CoT 推理或未公开信息 */
  reason: string;
}

export interface PveMatchAiMetrics {
  apiCalls: number;
  fastLocalDecisions: number;
  fallbackDecisions: number;
  timeouts: number;
  invalidResponses: number;
  inputTokens: number;
  cachedInputTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  estimatedCostUsd: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
}

export interface PveMatchSummary {
  mode: PveMode;
  stageId: string | null;
  stageName: string;
  enemyName: string;
  winner: PlayerSide | null;
  playerWon: boolean;
  rounds: number;
  lostCharacters: number;
  reactionsTriggered: number;
  earnedStars: 0 | 1 | 2 | 3;
  starResults: Array<PveStarCriterion & { achieved: boolean }>;
  metrics: PveMatchAiMetrics;
  recentNotes: PveTacticalNote[];
}

export interface RoomPveState {
  mode: PveMode;
  stageId: string | null;
  stageName: string;
  enemyName: string;
  difficulty: AiDifficulty;
  personality: AiPersonality;
  aiBackend: 'deepseek' | 'heuristic';
  aiThinking: boolean;
  lastTacticalNote: PveTacticalNote | null;
  summary: PveMatchSummary | null;
}

export interface PveStageProgressEntry {
  cleared: boolean;
  bestStars: 0 | 1 | 2 | 3;
  bestRounds: number | null;
  attempts: number;
  clearedAt: number | null;
}

export interface PveProgressStoreData {
  version: 1;
  stages: Record<string, PveStageProgressEntry>;
}
