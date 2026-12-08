import { useCallback, useEffect, useState } from 'react';
import {
  PRESET_DECKS,
  type DeckShareDecodeResult,
  type DeckShareEncodeResult,
  type DeckSpec,
  type DeckValidationResult,
  type SavedDeckRecord,
} from '@gitcg/shared';

const BASE = import.meta.env.BASE_URL || '/gitcg/';
const STORAGE_DECKS = 'polaris:gitcg:decks:v1';

function loadInitialDecks(): SavedDeckRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_DECKS);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedDeckRecord[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    /* ignore */
  }
  return PRESET_DECKS.map((p) => ({
    id: `saved-${p.id}`,
    name: p.name,
    deck: { characters: [...p.deck.characters], cards: [...p.deck.cards] },
    updatedAt: Date.now(),
    source: 'preset',
  }));
}

export function useSavedDecks() {
  const [savedDecks, setSavedDecks] = useState<SavedDeckRecord[]>(loadInitialDecks);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_DECKS, JSON.stringify(savedDecks));
    } catch {
      /* ignore quota error */
    }
  }, [savedDecks]);

  const upsertDeck = useCallback((record: Omit<SavedDeckRecord, 'updatedAt'>) => {
    const stamped: SavedDeckRecord = {
      ...record,
      deck: {
        characters: [...record.deck.characters],
        cards: [...record.deck.cards],
      },
      updatedAt: Date.now(),
    };
    setSavedDecks((prev) => {
      const idx = prev.findIndex((d) => d.id === stamped.id);
      if (idx === -1) return [stamped, ...prev];
      const next = prev.slice();
      next[idx] = stamped;
      return next;
    });
    return stamped;
  }, []);

  const createDeck = useCallback((name: string, deck: DeckSpec, source: SavedDeckRecord['source'] = 'custom') => {
    const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    return upsertDeck({ id, name, deck, source });
  }, [upsertDeck]);

  const renameDeck = useCallback((id: string, name: string) => {
    const clean = name.trim().slice(0, 32) || '未命名牌组';
    setSavedDecks((prev) => prev.map((d) => (d.id === id ? { ...d, name: clean, updatedAt: Date.now() } : d)));
  }, []);

  const duplicateDeck = useCallback((id: string) => {
    const src = savedDecks.find((d) => d.id === id);
    if (!src) return null;
    return createDeck(`${src.name} (副本)`.slice(0, 32), src.deck, 'custom');
  }, [savedDecks, createDeck]);

  const deleteDeck = useCallback((id: string) => {
    setSavedDecks((prev) => prev.filter((d) => d.id !== id));
  }, []);

  const validateDeckServer = useCallback(async (deck: DeckSpec): Promise<DeckValidationResult> => {
    const res = await fetch(`${BASE}api/deck/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deck }),
    });
    const json = (await res.json()) as { validation?: DeckValidationResult };
    return json.validation ?? { ok: false, message: '服务端牌组校验失败' };
  }, []);

  const encodeShareCodeServer = useCallback(async (deck: DeckSpec): Promise<{ ok: true; data: DeckShareEncodeResult } | { ok: false; message: string }> => {
    const res = await fetch(`${BASE}api/deck/encode`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deck }),
    });
    const json = (await res.json()) as { ok: boolean; data?: DeckShareEncodeResult; error?: { message: string } };
    if (!json.ok || !json.data) return { ok: false, message: json.error?.message ?? '导出分享码失败' };
    return { ok: true, data: json.data };
  }, []);

  const decodeShareCodeServer = useCallback(async (code: string): Promise<{ ok: true; data: DeckShareDecodeResult } | { ok: false; message: string }> => {
    const res = await fetch(`${BASE}api/deck/decode`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const json = (await res.json()) as { ok: boolean; data?: DeckShareDecodeResult; error?: { message: string } };
    if (!json.ok || !json.data) return { ok: false, message: json.error?.message ?? '分享码解析失败' };
    return { ok: true, data: json.data };
  }, []);

  return {
    savedDecks,
    upsertDeck,
    createDeck,
    renameDeck,
    duplicateDeck,
    deleteDeck,
    validateDeckServer,
    encodeShareCodeServer,
    decodeShareCodeServer,
  };
}
