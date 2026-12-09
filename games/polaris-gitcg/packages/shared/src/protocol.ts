/**
 * 七圣召唤前后端通信协议（v1）—— 零 AGPL 依赖，纯可序列化 JSON 契约。
 * 所有向客户端下发的状态、合法行动与事件均经过严格的白名单裁剪。
 */

import type { RoomPveState } from './pve.js';

export const PROTOCOL_VERSION = 1 as const;
export const GITCG_GAME_VERSION = 'v7.1.0' as const;

export type PlayerSide = 0 | 1;

/** 七元素及骰子类型枚举（对应 @gi-tcg/typings DiceType 值） */
export const DICE_CODE = {
  UNSPECIFIED: 0,
  CRYO: 1,
  HYDRO: 2,
  PYRO: 3,
  ELECTRO: 4,
  ANEMO: 5,
  GEO: 6,
  DENDRO: 7,
  OMNI: 8,
} as const;

export type DiceCode = (typeof DICE_CODE)[keyof typeof DICE_CODE];

export const DICE_REQUIREMENT_CODE = {
  VOID: 0,
  CRYO: 1,
  HYDRO: 2,
  PYRO: 3,
  ELECTRO: 4,
  ANEMO: 5,
  GEO: 6,
  DENDRO: 7,
  ALIGNED: 8,
  ENERGY: 9,
  LEGEND: 10,
} as const;

export interface DiceCostItem {
  type: number;
  count: number;
}

export interface DeckSpec {
  characters: number[];
  cards: number[];
}

export interface DeckValidationResult {
  ok: boolean;
  code?: 'INVALID_CHARACTER_COUNT' | 'DUPLICATE_CHARACTER' | 'UNKNOWN_CHARACTER' | 'INVALID_CARD_COUNT' | 'UNKNOWN_CARD' | 'COPY_LIMIT_EXCEEDED' | 'LEGEND_LIMIT_EXCEEDED' | 'MISSING_RELATED_CHARACTER' | 'MISSING_RELATED_TAG';
  message?: string;
  minVersion?: string;
}

/** 我方手牌（明文） */
export interface VisibleHandCard {
  kind: 'visible';
  id: number;
  definitionId: number;
  name: string;
  entityType: number;
  cost: DiceCostItem[];
}

/** 对方隐藏手牌（严格白名单：绝不暴露 entityId / definitionId / tags / flags） */
export interface HiddenHandCard {
  kind: 'hidden';
  slotIndex: number;
}

export type SanitizedHandCard = VisibleHandCard | HiddenHandCard;

export interface SanitizedAttachment {
  id: number;
  kind: 'aura' | 'entity';
  aura?: number;
  definitionId?: number;
  name?: string;
  variables?: Record<string, number>;
}

export interface SanitizedSkillView {
  definitionId: number;
  name: string;
  skillType: number;
  cost: DiceCostItem[];
  disabled?: boolean;
}

export interface SanitizedCharacterView {
  id: number;
  definitionId: number;
  name: string;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  alive: boolean;
  aura: number;
  skills: SanitizedSkillView[];
  equipments: SanitizedEntityView[];
  statuses: SanitizedEntityView[];
  attachments: SanitizedAttachment[];
}

export interface SanitizedEntityView {
  id: number;
  definitionId: number;
  name: string;
  entityType: number;
  variables: Record<string, number>;
  attachments: SanitizedAttachment[];
}

export interface SanitizedPlayerView {
  side: PlayerSide;
  activeCharacterId: number;
  characters: SanitizedCharacterView[];
  hands: SanitizedHandCard[];
  handCount: number;
  pileCount: number;
  dice: number[] | null;
  diceCount: number;
  combatStatuses: SanitizedEntityView[];
  summons: SanitizedEntityView[];
  supports: SanitizedEntityView[];
  declaredEnd: boolean;
  legendUsed: boolean;
}

export type LegalActionKind = 'switchActive' | 'playCard' | 'useSkill' | 'elementalTuning' | 'declareEnd';

export interface LegalActionPreviewItem {
  type: 'damage' | 'heal' | 'applyAura' | 'switchActive' | 'createEntity' | 'other';
  targetId?: number;
  damage?: number;
  damageType?: number;
  reactionType?: number;
  heal?: number;
  elementType?: number;
}

export interface LegalActionView {
  index: number;
  kind: LegalActionKind;
  label: string;
  valid: boolean;
  validityCode: number;
  validityReason?: string;
  isFast: boolean;
  requiredCost: DiceCostItem[];
  autoSelectedDice: number[];
  preview?: LegalActionPreviewItem[];
  characterId?: number;
  characterDefinitionId?: number;
  skillDefinitionId?: number;
  cardId?: number;
  cardDefinitionId?: number;
  targetIds?: number[];
}

export type PendingPromptView =
  | {
      promptId: string;
      stateVersion: number;
      method: 'switchHands';
      handCardIds: number[];
    }
  | {
      promptId: string;
      stateVersion: number;
      method: 'chooseActive';
      candidateIds: number[];
    }
  | {
      promptId: string;
      stateVersion: number;
      method: 'rerollDice';
      dice: number[];
    }
  | {
      promptId: string;
      stateVersion: number;
      method: 'selectCard';
      candidateDefinitionIds: number[];
    }
  | {
      promptId: string;
      stateVersion: number;
      method: 'action';
      actions: LegalActionView[];
    };

export interface PlayerVisibleState {
  protocolVersion: typeof PROTOCOL_VERSION;
  gameVersion: typeof GITCG_GAME_VERSION;
  stateVersion: number;
  roundNumber: number;
  phase: string;
  currentTurn: number;
  winner: PlayerSide | null;
  viewer: PlayerSide;
  players: [SanitizedPlayerView, SanitizedPlayerView];
  pendingPrompt: PendingPromptView | null;
}

export type GitcgGameEventType =
  | 'phase_changed'
  | 'round_started'
  | 'turn_switched'
  | 'skill_used'
  | 'card_played'
  | 'damage'
  | 'heal'
  | 'aura_applied'
  | 'entity_created'
  | 'entity_removed'
  | 'var_modified'
  | 'active_switched'
  | 'dice_updated'
  | 'hands_switched'
  | 'game_ended';

export interface GitcgGameEvent {
  seq: number;
  stateVersion: number;
  type: GitcgGameEventType;
  side?: PlayerSide;
  summary: string;
  data: Record<string, unknown>;
}

export type PlayerActionSubmission =
  | { method: 'switchHands'; removedHandIds: number[] }
  | { method: 'chooseActive'; activeCharacterId: number }
  | { method: 'rerollDice'; diceToReroll: number[] }
  | { method: 'selectCard'; selectedDefinitionId: number }
  | { method: 'action'; chosenActionIndex: number; usedDice: number[] };

/* ------------------------------ 房间与平台接入契约 ------------------------------ */

export type RoomStatus = 'waiting' | 'playing' | 'finished';
export type ConnectionStatus = 'online' | 'offline';

export interface RoomPlayer {
  id: string;
  nickname: string;
  side: PlayerSide;
  isHost: boolean;
  isReady: boolean;
  status: ConnectionStatus;
  deckId: string;
  deckName: string;
  isAi?: boolean;
}

export interface RoomSnapshot {
  game: 'gitcg';
  gameVersion: typeof GITCG_GAME_VERSION;
  code: string;
  hostId: string;
  status: RoomStatus;
  players: RoomPlayer[];
  invitePath: string;
  serverNow: number;
  mode?: 'pvp' | 'pve';
  pve?: RoomPveState;
}

export type ErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_IN_GAME'
  | 'NOT_HOST'
  | 'NOT_READY'
  | 'NOT_ENOUGH_PLAYERS'
  | 'INVALID_NICKNAME'
  | 'INVALID_SESSION'
  | 'INVALID_DECK'
  | 'INVALID_ACTION'
  | 'STALE_PROMPT'
  | 'DUPLICATE_REQUEST'
  | 'MATCH_ENDED'
  | 'AI_UNAVAILABLE'
  | 'AI_BUDGET_EXCEEDED'
  | 'INVALID_STAGE'
  | 'INTERNAL_ERROR';

export interface ApiError {
  code: ErrorCode;
  message: string;
}

export type AckResponse<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export interface JoinRoomResult {
  room: RoomSnapshot;
  playerId: string;
  side: PlayerSide;
  sessionToken: string;
  state: PlayerVisibleState | null;
  events: GitcgGameEvent[];
}

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;

export function normalizeRoomCode(input: string): string {
  return String(input ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export function validateNickname(input: string): { valid: boolean; value: string; error?: string } {
  const value = String(input ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (value.length < 1) return { valid: false, value, error: '请输入昵称' };
  if ([...value].length > 12) return { valid: false, value, error: '昵称最多 12 个字符' };
  return { valid: true, value };
}

/* ------------------------------ 卡牌图鉴与牌组构筑契约 ------------------------------ */

export interface CatalogSkillView {
  id: number;
  name: string;
  englishName: string;
  skillType: 'normal' | 'elemental' | 'burst' | 'passive' | 'technique';
  description: string;
  playCost: DiceCostItem[];
}

export interface CatalogCharacterView {
  id: number;
  shareId: number | null;
  obtainable: boolean;
  sinceVersion: string | null;
  name: string;
  englishName: string;
  element: number;
  weaponTag: string;
  factionTags: string[];
  tags: string[];
  hp: number;
  maxEnergy: number;
  storyTitle: string;
  storyText: string;
  skills: CatalogSkillView[];
  relatedEntityIds: number[];
  talentCardIds: number[];
}

export interface CatalogActionCardView {
  id: number;
  shareId: number | null;
  obtainable: boolean;
  sinceVersion: string | null;
  type: 'eventCard' | 'equipment' | 'support';
  name: string;
  englishName: string;
  tags: string[];
  playCost: DiceCostItem[];
  description: string;
  storyTitle: string;
  storyText: string;
  relatedCharacterId: number | null;
  relatedCharacterTags: string[];
  relatedEntityIds: number[];
}

export interface CatalogDerivedEntityView {
  id: number;
  type: 'status' | 'combatStatus' | 'summon' | 'eventCard' | 'equipment' | 'support';
  name: string;
  englishName: string;
  description: string;
  tags: string[];
  shownTokenName?: string | null;
}

export interface CatalogKeywordView {
  id: number;
  name: string;
  description: string;
}

export interface CatalogPayload {
  gameVersion: typeof GITCG_GAME_VERSION;
  characters: CatalogCharacterView[];
  actionCards: CatalogActionCardView[];
  derivedEntities: Record<number, CatalogDerivedEntityView>;
  keywords: CatalogKeywordView[];
}

export interface SavedDeckRecord {
  id: string;
  name: string;
  deck: DeckSpec;
  updatedAt: number;
  source?: 'custom' | 'preset' | 'imported';
}

export interface DeckShareEncodeResult {
  code: string;
  format: 'official-genshin-v7.1.0';
}

export interface DeckShareDecodeResult {
  deck: DeckSpec;
  validation: DeckValidationResult;
  format: 'official-genshin-v7.1.0';
}
