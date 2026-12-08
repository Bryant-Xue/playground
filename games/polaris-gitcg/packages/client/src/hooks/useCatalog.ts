import { useEffect, useMemo, useState } from 'react';
import type {
  CatalogActionCardView,
  CatalogCharacterView,
  CatalogDerivedEntityView,
  CatalogKeywordView,
  CatalogPayload,
} from '@gitcg/shared';
import { syncServerAssetManifest } from '../assets/assetLoader';

const BASE = import.meta.env.BASE_URL || '/gitcg/';

let memoryCatalog: CatalogPayload | null = null;
let inflight: Promise<CatalogPayload> | null = null;

async function fetchCatalog(): Promise<CatalogPayload> {
  if (memoryCatalog) return memoryCatalog;
  if (!inflight) {
    inflight = (async () => {
      await syncServerAssetManifest(BASE);
      const res = await fetch(`${BASE}api/catalog`);
      if (!res.ok) throw new Error(`加载卡牌目录失败（HTTP ${res.status}）`);
      const json = (await res.json()) as { ok: boolean; catalog: CatalogPayload };
      if (!json.ok || !json.catalog) throw new Error('卡牌目录响应无效');
      memoryCatalog = json.catalog;
      return json.catalog;
    })();
  }
  return inflight;
}

export interface CatalogIndex {
  loading: boolean;
  error: string | null;
  catalog: CatalogPayload | null;
  charMap: Map<number, CatalogCharacterView>;
  actionCardMap: Map<number, CatalogActionCardView>;
  derivedMap: Map<number, CatalogDerivedEntityView>;
  keywordMap: Map<string, CatalogKeywordView>;
  getName: (id: number) => string;
  skillName: (id: number) => string;
}

export function useCatalog(): CatalogIndex {
  const [catalog, setCatalog] = useState<CatalogPayload | null>(memoryCatalog);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (memoryCatalog) {
      setCatalog(memoryCatalog);
      return;
    }
    let alive = true;
    fetchCatalog()
      .then((c) => {
        if (alive) setCatalog(c);
      })
      .catch((err) => {
        if (alive) setError((err as Error).message);
      });
    return () => {
      alive = false;
    };
  }, []);

  return useMemo(() => {
    const charMap = new Map<number, CatalogCharacterView>();
    const actionCardMap = new Map<number, CatalogActionCardView>();
    const derivedMap = new Map<number, CatalogDerivedEntityView>();
    const keywordMap = new Map<string, CatalogKeywordView>();
    const skillMap = new Map<number, string>();

    if (catalog) {
      for (const ch of catalog.characters) {
        charMap.set(ch.id, ch);
        for (const sk of ch.skills) skillMap.set(sk.id, sk.name);
      }
      for (const ac of catalog.actionCards) actionCardMap.set(ac.id, ac);
      for (const ent of Object.values(catalog.derivedEntities)) derivedMap.set(ent.id, ent);
      for (const kw of catalog.keywords) keywordMap.set(kw.name, kw);
    }

    const getName = (id: number): string =>
      charMap.get(id)?.name ?? actionCardMap.get(id)?.name ?? derivedMap.get(id)?.name ?? `#${id}`;

    const skillName = (id: number): string => skillMap.get(id) ?? `技能#${id}`;

    return {
      loading: !catalog && !error,
      error,
      catalog,
      charMap,
      actionCardMap,
      derivedMap,
      keywordMap,
      getName,
      skillName,
    };
  }, [catalog, error]);
}
