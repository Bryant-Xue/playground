/**
 * 七圣召唤 v7.1.0 卡牌静态与可执行目录（单一真相来源）：
 *  - 可执行定义严格锁定 @gi-tcg/data@0.21.0 的 v7.1.0 版本
 *  - 中文本地化、英文名、描述、关键词与 shareId / sinceVersion 来源于 @gi-tcg/assets-manager@0.21.0
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DICE_CODE,
  DICE_REQUIREMENT_CODE,
  GITCG_GAME_VERSION,
  type CatalogActionCardView,
  type CatalogCharacterView,
  type CatalogDerivedEntityView,
  type CatalogKeywordView,
  type CatalogPayload,
  type CatalogSkillView,
  type DiceCostItem,
} from '@gitcg/shared';
import { loadGitcgData, type CharacterDefinition, type EntityDefinition, type GameData } from './vendor.js';

export interface RawPlayCost {
  type: string;
  count: number;
}

export interface RawSkillMeta {
  id: number;
  name: string;
  englishName?: string;
  type?: string;
  description?: string;
  playCost?: RawPlayCost[];
  hidden?: boolean;
}

export interface ChsCharacterMeta {
  id: number;
  shareId?: number | null;
  sinceVersion?: string | null;
  name: string;
  englishName?: string;
  tags: string[];
  hp?: number;
  maxEnergy?: number;
  storyTitle?: string | null;
  storyText?: string | null;
  skills?: RawSkillMeta[];
}

export interface ChsEntityMeta {
  id: number;
  shareId?: number | null;
  sinceVersion?: string | null;
  type: string;
  name: string;
  englishName?: string;
  tags: string[];
  playCost?: RawPlayCost[];
  description?: string;
  storyTitle?: string | null;
  storyText?: string | null;
  shownTokenName?: string | null;
  relatedCharacterId: number | null;
  relatedCharacterTags: string[];
}

export interface ChsKeywordMeta {
  id: number;
  name: string;
  description: string;
}

export interface NonStandardEntryDetail {
  id: number;
  name: string;
  type: string;
  tags: string[];
  reason: string;
}

export interface CatalogAuditReport {
  gameVersion: string;
  executableCharacters: number;
  uniqueCharacterIds: number;
  obtainableStandardCharacters: number;
  nonStandardCharacters: number;
  nonStandardCharacterDetails: NonStandardEntryDetail[];
  executableActionCards: number;
  actionCardsByType: { eventCard: number; equipment: number; support: number };
  obtainableStandardActionCards: number;
  obtainableActionCardsByType: { eventCard: number; equipment: number; support: number };
  nonDeckableActionCards: number;
  nonDeckableActionCardsByType: { eventCard: number; equipment: number; support: number };
  derivedEntities: number;
  derivedEntitiesByType: { status: number; combatStatus: number; summon: number };
  totalEntities: number;
  uniqueEntityIds: number;
  charEntityIdOverlap: number[];
  keywordsCount: number;
  shareIdCoverage: { expected: number; mapped: number; missing: number[] };
  missingChsCharacters: number[];
  missingChsActionCards: number[];
  duplicateCharacterIds: number[];
  duplicateEntityIds: number[];
}

const RAW_COST_MAP: Record<string, number> = {
  GCG_COST_DICE_VOID: DICE_REQUIREMENT_CODE.VOID,
  GCG_COST_DICE_CRYO: DICE_REQUIREMENT_CODE.CRYO,
  GCG_COST_DICE_HYDRO: DICE_REQUIREMENT_CODE.HYDRO,
  GCG_COST_DICE_PYRO: DICE_REQUIREMENT_CODE.PYRO,
  GCG_COST_DICE_ELECTRO: DICE_REQUIREMENT_CODE.ELECTRO,
  GCG_COST_DICE_ANEMO: DICE_REQUIREMENT_CODE.ANEMO,
  GCG_COST_DICE_GEO: DICE_REQUIREMENT_CODE.GEO,
  GCG_COST_DICE_DENDRO: DICE_REQUIREMENT_CODE.DENDRO,
  GCG_COST_DICE_SAME: DICE_REQUIREMENT_CODE.ALIGNED,
  GCG_COST_ENERGY: DICE_REQUIREMENT_CODE.ENERGY,
  GCG_COST_LEGEND: DICE_REQUIREMENT_CODE.LEGEND,
};

const ELEMENT_TAG_MAP: Record<string, number> = {
  GCG_TAG_ELEMENT_CRYO: DICE_CODE.CRYO,
  GCG_TAG_ELEMENT_HYDRO: DICE_CODE.HYDRO,
  GCG_TAG_ELEMENT_PYRO: DICE_CODE.PYRO,
  GCG_TAG_ELEMENT_ELECTRO: DICE_CODE.ELECTRO,
  GCG_TAG_ELEMENT_ANEMO: DICE_CODE.ANEMO,
  GCG_TAG_ELEMENT_GEO: DICE_CODE.GEO,
  GCG_TAG_ELEMENT_DENDRO: DICE_CODE.DENDRO,
};

const SKILL_TAG_MAP: Record<string, CatalogSkillView['skillType']> = {
  GCG_SKILL_TAG_A: 'normal',
  GCG_SKILL_TAG_E: 'elemental',
  GCG_SKILL_TAG_Q: 'burst',
  GCG_SKILL_TAG_PASSIVE: 'passive',
  GCG_SKILL_TAG_VEHICLE: 'technique',
};

function stripRichTags(text: string | null | undefined): string {
  return String(text ?? '')
    .replace(/<color=[^>]+>/g, '')
    .replace(/<\/color>/g, '')
    .replace(/\\n/g, '\n')
    .trim();
}

function mapRawPlayCost(costs: RawPlayCost[] | undefined): DiceCostItem[] {
  return (costs ?? [])
    .filter((c) => typeof c.count === 'number' && c.count > 0)
    .map((c) => ({
      type: RAW_COST_MAP[c.type] ?? DICE_REQUIREMENT_CODE.VOID,
      count: c.count,
    }));
}

export function resolveAssetsDataDir(): string {
  let cur = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    const candidate = path.join(cur, 'node_modules/@gi-tcg/assets-manager/dist/data');
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  throw new Error('Cannot locate @gi-tcg/assets-manager/dist/data');
}

export function isActionCardEntity(e: EntityDefinition): boolean {
  return e.type === 'eventCard' || e.type === 'equipment' || e.type === 'support';
}

export class GitcgCatalog {
  readonly data: GameData;
  readonly charsById = new Map<number, CharacterDefinition>();
  readonly entitiesById = new Map<number, EntityDefinition>();
  readonly actionCardsById = new Map<number, EntityDefinition>();
  readonly chsChars = new Map<number, ChsCharacterMeta>();
  readonly chsEntities = new Map<number, ChsEntityMeta>();
  readonly keywords: CatalogKeywordView[] = [];
  readonly shareIdToDefId = new Map<number, number>();
  readonly defIdToShareId = new Map<number, number>();
  readonly skillNames = new Map<number, string>();
  private publicCatalogCache: CatalogPayload | null = null;
  private charViewMapCache: Map<number, CatalogCharacterView> | null = null;
  private actionViewMapCache: Map<number, CatalogActionCardView> | null = null;

  constructor() {
    this.data = loadGitcgData(GITCG_GAME_VERSION);
    for (const ch of this.data.characters.values()) {
      this.charsById.set(ch.id, ch);
    }
    for (const ent of this.data.entities.values()) {
      this.entitiesById.set(ent.id, ent);
      if (isActionCardEntity(ent)) {
        this.actionCardsById.set(ent.id, ent);
      }
    }

    const dataDir = resolveAssetsDataDir();
    const chsDir = path.join(dataDir, 'CHS');
    const rawChars = JSON.parse(readFileSync(path.join(chsDir, 'characters.json'), 'utf8')) as ChsCharacterMeta[];
    const rawEntities = JSON.parse(readFileSync(path.join(chsDir, 'entities.json'), 'utf8')) as ChsEntityMeta[];
    const rawKeywords = JSON.parse(readFileSync(path.join(chsDir, 'keywords.json'), 'utf8')) as ChsKeywordMeta[];
    const rawShareIds = JSON.parse(readFileSync(path.join(dataDir, 'share_id.json'), 'utf8')) as Record<string, number>;

    for (const c of rawChars) {
      this.chsChars.set(c.id, c);
      for (const sk of c.skills ?? []) {
        this.skillNames.set(sk.id, sk.name);
      }
    }
    for (const e of rawEntities) {
      this.chsEntities.set(e.id, e);
    }
    for (const kw of rawKeywords) {
      this.keywords.push({
        id: kw.id,
        name: stripRichTags(kw.name),
        description: stripRichTags(kw.description),
      });
    }
    for (const [sidStr, defId] of Object.entries(rawShareIds)) {
      const sid = Number(sidStr);
      this.shareIdToDefId.set(sid, defId);
      this.defIdToShareId.set(defId, sid);
    }
  }

  characterName(id: number): string {
    return this.chsChars.get(id)?.name ?? `角色#${id}`;
  }

  entityName(id: number): string {
    return this.chsEntities.get(id)?.name ?? `实体#${id}`;
  }

  skillName(id: number): string {
    return this.skillNames.get(id) ?? `技能#${id}`;
  }

  private ensureViewMaps(): void {
    if (this.charViewMapCache && this.actionViewMapCache) return;
    const pub = this.toPublicCatalog();
    this.charViewMapCache = new Map(pub.characters.map((c) => [c.id, c]));
    this.actionViewMapCache = new Map(pub.actionCards.map((a) => [a.id, a]));
  }

  getCharacterView(id: number): CatalogCharacterView | undefined {
    this.ensureViewMaps();
    return this.charViewMapCache!.get(id);
  }

  getActionCardView(id: number): CatalogActionCardView | undefined {
    this.ensureViewMaps();
    return this.actionViewMapCache!.get(id);
  }

  getDerivedView(id: number): CatalogDerivedEntityView | undefined {
    return this.toPublicCatalog().derivedEntities[id];
  }

  getName(id: number): string {
    return this.chsChars.get(id)?.name ?? this.chsEntities.get(id)?.name ?? `卡牌#${id}`;
  }

  audit(): CatalogAuditReport {
    const chars = [...this.data.characters.values()];
    const entities = [...this.data.entities.values()];
    const actionCards = entities.filter(isActionCardEntity);
    const derived = entities.filter((e) => !isActionCardEntity(e));

    const seenChar = new Set<number>();
    const dupChar: number[] = [];
    for (const c of chars) {
      if (seenChar.has(c.id)) dupChar.push(c.id);
      seenChar.add(c.id);
    }

    const seenEnt = new Set<number>();
    const dupEnt: number[] = [];
    for (const e of entities) {
      if (seenEnt.has(e.id)) dupEnt.push(e.id);
      seenEnt.add(e.id);
    }

    const charEntityIdOverlap = entities.filter((e) => seenChar.has(e.id)).map((e) => e.id);
    const missingChsCharacters = chars.filter((c) => !this.chsChars.has(c.id)).map((c) => c.id);
    const missingChsActionCards = actionCards.filter((c) => !this.chsEntities.has(c.id)).map((c) => c.id);

    const stdChars = chars.filter((c) => typeof this.chsChars.get(c.id)?.shareId === 'number');
    const nonStdChars = chars.filter((c) => typeof this.chsChars.get(c.id)?.shareId !== 'number');

    const stdActionCards = actionCards.filter((c) => typeof this.chsEntities.get(c.id)?.shareId === 'number');
    const nonStdActionCards = actionCards.filter((c) => typeof this.chsEntities.get(c.id)?.shareId !== 'number');

    const expectedShareIds = stdChars.length + stdActionCards.length;
    const missingShareIds = [
      ...stdChars.map((c) => c.id).filter((id) => !this.defIdToShareId.has(id)),
      ...stdActionCards.map((c) => c.id).filter((id) => !this.defIdToShareId.has(id)),
    ];

    return {
      gameVersion: GITCG_GAME_VERSION,
      executableCharacters: chars.length,
      uniqueCharacterIds: seenChar.size,
      obtainableStandardCharacters: stdChars.length,
      nonStandardCharacters: nonStdChars.length,
      nonStandardCharacterDetails: nonStdChars.map((c) => {
        const meta = this.chsChars.get(c.id);
        return {
          id: c.id,
          name: meta?.name ?? `角色#${c.id}`,
          type: 'character',
          tags: meta?.tags ?? [],
          reason: c.id === 1212
            ? '芙宁娜局内始基力形态切换卡面（荒/芒切换衍生，非直接构筑卡）'
            : c.id >= 6601 && c.id <= 6604
              ? 'PvE/BOSS 若陀龙王四元素形态（不可直接编入标准 PvP 牌组）'
              : '剧情/特殊形态/PvE 不可直接构筑角色',
        };
      }),
      executableActionCards: actionCards.length,
      actionCardsByType: {
        eventCard: actionCards.filter((e) => e.type === 'eventCard').length,
        equipment: actionCards.filter((e) => e.type === 'equipment').length,
        support: actionCards.filter((e) => e.type === 'support').length,
      },
      obtainableStandardActionCards: stdActionCards.length,
      obtainableActionCardsByType: {
        eventCard: stdActionCards.filter((e) => e.type === 'eventCard').length,
        equipment: stdActionCards.filter((e) => e.type === 'equipment').length,
        support: stdActionCards.filter((e) => e.type === 'support').length,
      },
      nonDeckableActionCards: nonStdActionCards.length,
      nonDeckableActionCardsByType: {
        eventCard: nonStdActionCards.filter((e) => e.type === 'eventCard').length,
        equipment: nonStdActionCards.filter((e) => e.type === 'equipment').length,
        support: nonStdActionCards.filter((e) => e.type === 'support').length,
      },
      derivedEntities: derived.length,
      derivedEntitiesByType: {
        status: derived.filter((e) => e.type === 'status').length,
        combatStatus: derived.filter((e) => e.type === 'combatStatus').length,
        summon: derived.filter((e) => e.type === 'summon').length,
      },
      totalEntities: entities.length,
      uniqueEntityIds: seenEnt.size,
      charEntityIdOverlap,
      keywordsCount: this.keywords.length,
      shareIdCoverage: {
        expected: expectedShareIds,
        mapped: this.shareIdToDefId.size,
        missing: missingShareIds,
      },
      missingChsCharacters,
      missingChsActionCards,
      duplicateCharacterIds: dupChar,
      duplicateEntityIds: dupEnt,
    };
  }

  /** 生成面向客户端图鉴与构筑器的完整可序列化目录 */
  toPublicCatalog(): CatalogPayload {
    if (this.publicCatalogCache) return this.publicCatalogCache;

    const derivedEntities: Record<number, CatalogDerivedEntityView> = {};
    const talentByCharId = new Map<number, number[]>();
    const derivedIdsByCharPrefix = new Map<number, number[]>();

    for (const ent of this.data.entities.values()) {
      const meta = this.chsEntities.get(ent.id);
      if (!meta) continue;
      if (!isActionCardEntity(ent) || typeof meta.shareId !== 'number') {
        derivedEntities[ent.id] = {
          id: ent.id,
          type: ent.type as CatalogDerivedEntityView['type'],
          name: meta.name,
          englishName: meta.englishName ?? '',
          description: stripRichTags(meta.description),
          tags: [...meta.tags],
          shownTokenName: meta.shownTokenName ?? null,
        };
      }
      if (!isActionCardEntity(ent)) {
        const prefix4 = Math.floor(ent.id / 10);
        if (this.charsById.has(prefix4)) {
          const list = derivedIdsByCharPrefix.get(prefix4) ?? [];
          list.push(ent.id);
          derivedIdsByCharPrefix.set(prefix4, list);
        }
      }
      if (isActionCardEntity(ent) && typeof meta.shareId === 'number' && meta.relatedCharacterId) {
        const list = talentByCharId.get(meta.relatedCharacterId) ?? [];
        list.push(ent.id);
        talentByCharId.set(meta.relatedCharacterId, list);
      }
    }

    const derivedList = Object.values(derivedEntities);
    const matchRelatedEntities = (texts: string[], initialIds: number[] = []): number[] => {
      const ids = new Set<number>(initialIds);
      const combined = texts.join('\n');
      for (const d of derivedList) {
        if (d.name && d.name.length >= 2 && combined.includes(d.name)) {
          ids.add(d.id);
        }
      }
      return [...ids].slice(0, 12);
    };

    const characters: CatalogCharacterView[] = [];
    for (const ch of this.data.characters.values()) {
      const meta = this.chsChars.get(ch.id);
      if (!meta || typeof meta.shareId !== 'number') continue;
      const elTag = meta.tags.find((t) => t in ELEMENT_TAG_MAP);
      const element = elTag ? ELEMENT_TAG_MAP[elTag]! : DICE_CODE.OMNI;
      const weaponTag = meta.tags.find((t) => t.startsWith('GCG_TAG_WEAPON_')) ?? 'GCG_TAG_WEAPON_NONE';
      const factionTags = meta.tags.filter((t) => t.startsWith('GCG_TAG_NATION_') || t.startsWith('GCG_TAG_CAMP_'));

      const skills: CatalogSkillView[] = (meta.skills ?? [])
        .filter((sk) => !sk.hidden)
        .map((sk) => ({
          id: sk.id,
          name: sk.name,
          englishName: sk.englishName ?? '',
          skillType: SKILL_TAG_MAP[sk.type ?? ''] ?? 'passive',
          description: stripRichTags(sk.description),
          playCost: mapRawPlayCost(sk.playCost),
        }));

      const relatedEntityIds = matchRelatedEntities(
        skills.map((s) => s.description),
        derivedIdsByCharPrefix.get(ch.id) ?? [],
      );

      characters.push({
        id: ch.id,
        shareId: meta.shareId ?? null,
        obtainable: true,
        sinceVersion: meta.sinceVersion ?? null,
        name: meta.name,
        englishName: meta.englishName ?? '',
        element,
        weaponTag,
        factionTags,
        tags: [...meta.tags],
        hp: meta.hp ?? Number(ch.varConfigs.maxHealth.initialValue ?? 10),
        maxEnergy: meta.maxEnergy ?? Number(ch.varConfigs.maxEnergy.initialValue ?? 2),
        storyTitle: meta.storyTitle ?? '',
        storyText: stripRichTags(meta.storyText),
        skills,
        relatedEntityIds,
        talentCardIds: talentByCharId.get(ch.id) ?? [],
      });
    }
    characters.sort((a, b) => a.id - b.id);

    const actionCards: CatalogActionCardView[] = [];
    for (const ent of this.actionCardsById.values()) {
      const meta = this.chsEntities.get(ent.id);
      if (!meta || typeof meta.shareId !== 'number') continue;
      const desc = stripRichTags(meta.description);
      actionCards.push({
        id: ent.id,
        shareId: meta.shareId ?? null,
        obtainable: true,
        sinceVersion: meta.sinceVersion ?? null,
        type: ent.type as 'eventCard' | 'equipment' | 'support',
        name: meta.name,
        englishName: meta.englishName ?? '',
        tags: [...meta.tags],
        playCost: mapRawPlayCost(meta.playCost),
        description: desc,
        storyTitle: meta.storyTitle ?? '',
        storyText: stripRichTags(meta.storyText),
        relatedCharacterId: meta.relatedCharacterId,
        relatedCharacterTags: [...meta.relatedCharacterTags],
        relatedEntityIds: matchRelatedEntities([desc]),
      });
    }
    actionCards.sort((a, b) => a.id - b.id);

    this.publicCatalogCache = {
      gameVersion: GITCG_GAME_VERSION,
      characters,
      actionCards,
      derivedEntities,
      keywords: this.keywords,
    };
    return this.publicCatalogCache;
  }
}

let cachedCatalog: GitcgCatalog | null = null;
export function getCatalog(): GitcgCatalog {
  if (!cachedCatalog) cachedCatalog = new GitcgCatalog();
  return cachedCatalog;
}
