/**
 * 七圣召唤 v7.1.0 卡牌静态与可执行目录（单一真相来源）：
 *  - 可执行定义严格锁定 @gi-tcg/data@0.21.0 的 v7.1.0 版本
 *  - 中文本地化与 shareId / sinceVersion 来源于 @gi-tcg/assets-manager@0.21.0
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GITCG_GAME_VERSION } from '@gitcg/shared';
import { loadGitcgData, type CharacterDefinition, type EntityDefinition, type GameData } from './vendor.js';

export interface ChsCharacterMeta {
  id: number;
  shareId?: number;
  sinceVersion?: string | null;
  name: string;
  englishName?: string;
  tags: string[];
  skills?: { id: number; name: string; englishName?: string }[];
}

export interface ChsEntityMeta {
  id: number;
  shareId?: number;
  sinceVersion?: string | null;
  type: string;
  name: string;
  englishName?: string;
  tags: string[];
  relatedCharacterId: number | null;
  relatedCharacterTags: string[];
}

export interface CatalogAuditReport {
  gameVersion: string;
  executableCharacters: number;
  uniqueCharacterIds: number;
  executableActionCards: number;
  actionCardsByType: { eventCard: number; equipment: number; support: number };
  derivedEntities: number;
  totalEntities: number;
  uniqueEntityIds: number;
  obtainableStandardCharacters: number;
  obtainableStandardActionCards: number;
  missingChsCharacters: number[];
  missingChsActionCards: number[];
  duplicateCharacterIds: number[];
  duplicateEntityIds: number[];
}

function resolveAssetsChsDir(): string {
  let cur = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    const candidate = path.join(cur, 'node_modules/@gi-tcg/assets-manager/dist/data/CHS');
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  throw new Error('Cannot locate @gi-tcg/assets-manager/dist/data/CHS');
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
  readonly skillNames = new Map<number, string>();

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

    const chsDir = resolveAssetsChsDir();
    const rawChars = JSON.parse(readFileSync(path.join(chsDir, 'characters.json'), 'utf8')) as ChsCharacterMeta[];
    const rawEntities = JSON.parse(readFileSync(path.join(chsDir, 'entities.json'), 'utf8')) as ChsEntityMeta[];

    for (const c of rawChars) {
      this.chsChars.set(c.id, c);
      for (const sk of c.skills ?? []) {
        this.skillNames.set(sk.id, sk.name);
      }
    }
    for (const e of rawEntities) {
      this.chsEntities.set(e.id, e);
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

    const missingChsCharacters = chars.filter((c) => !this.chsChars.has(c.id)).map((c) => c.id);
    const missingChsActionCards = actionCards.filter((c) => !this.chsEntities.has(c.id)).map((c) => c.id);

    const obtainableStandardCharacters = chars.filter((c) => typeof this.chsChars.get(c.id)?.shareId === 'number').length;
    const obtainableStandardActionCards = actionCards.filter((c) => typeof this.chsEntities.get(c.id)?.shareId === 'number').length;

    return {
      gameVersion: GITCG_GAME_VERSION,
      executableCharacters: chars.length,
      uniqueCharacterIds: seenChar.size,
      executableActionCards: actionCards.length,
      actionCardsByType: {
        eventCard: actionCards.filter((e) => e.type === 'eventCard').length,
        equipment: actionCards.filter((e) => e.type === 'equipment').length,
        support: actionCards.filter((e) => e.type === 'support').length,
      },
      derivedEntities: derived.length,
      totalEntities: entities.length,
      uniqueEntityIds: seenEnt.size,
      obtainableStandardCharacters,
      obtainableStandardActionCards,
      missingChsCharacters,
      missingChsActionCards,
      duplicateCharacterIds: dupChar,
      duplicateEntityIds: dupEnt,
    };
  }
}

let cachedCatalog: GitcgCatalog | null = null;
export function getCatalog(): GitcgCatalog {
  if (!cachedCatalog) cachedCatalog = new GitcgCatalog();
  return cachedCatalog;
}
