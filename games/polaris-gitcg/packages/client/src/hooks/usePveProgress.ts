import { useCallback, useEffect, useState } from 'react';
import type {
  AiDifficulty,
  AiPersonality,
  PveMatchSummary,
  PvePracticeEnemyPreset,
  PveProgressStoreData,
  PveStagePublicInfo,
} from '@gitcg/shared';

const BASE = import.meta.env.BASE_URL || '/gitcg/';
const STORAGE_PVE_PROGRESS = 'polaris:gitcg:pveProgress:v1';

const EMPTY_PROGRESS: PveProgressStoreData = {
  version: 1,
  stages: {},
};

function readProgress(): PveProgressStoreData {
  try {
    const raw = localStorage.getItem(STORAGE_PVE_PROGRESS);
    if (!raw) return EMPTY_PROGRESS;
    const parsed = JSON.parse(raw) as PveProgressStoreData;
    if (parsed && parsed.version === 1 && parsed.stages && typeof parsed.stages === 'object') {
      return parsed;
    }
  } catch {
    /* ignore */
  }
  return EMPTY_PROGRESS;
}

export interface PveMetaPayload {
  aiStatus: {
    enabled: boolean;
    deepseekConfigured: boolean;
  };
  stages: PveStagePublicInfo[];
  practicePresets: PvePracticeEnemyPreset[];
  difficulties: Record<AiDifficulty, { label: string; desc: string }>;
  personalities: Record<AiPersonality, { label: string; desc: string }>;
}

export function usePveProgress() {
  const [meta, setMeta] = useState<PveMetaPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<PveProgressStoreData>(() => readProgress());

  useEffect(() => {
    let active = true;
    fetch(`${BASE}api/pve/stages`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.ok) return;
        setMeta({
          aiStatus: data.aiStatus,
          stages: data.stages,
          practicePresets: data.practicePresets,
          difficulties: data.difficulties,
          personalities: data.personalities,
        });
      })
      .catch(() => {
        /* ignore */
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const recordSummary = useCallback((summary: PveMatchSummary) => {
    if (summary.mode !== 'campaign' || !summary.stageId) return;
    const stageId = summary.stageId;
    setProgress((prev) => {
      const existing = prev.stages[stageId] ?? {
        cleared: false,
        bestStars: 0,
        bestRounds: null,
        attempts: 0,
        clearedAt: null,
      };
      const bestStars = Math.max(existing.bestStars, summary.earnedStars) as 0 | 1 | 2 | 3;
      const cleared = existing.cleared || summary.playerWon;
      const bestRounds = summary.playerWon
        ? existing.bestRounds === null
          ? summary.rounds
          : Math.min(existing.bestRounds, summary.rounds)
        : existing.bestRounds;
      const next: PveProgressStoreData = {
        version: 1,
        stages: {
          ...prev.stages,
          [stageId]: {
            cleared,
            bestStars,
            bestRounds,
            attempts: existing.attempts + 1,
            clearedAt: summary.playerWon ? (existing.clearedAt ?? Date.now()) : existing.clearedAt,
          },
        },
      };
      try {
        localStorage.setItem(STORAGE_PVE_PROGRESS, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const isStageUnlocked = useCallback(
    (stage: PveStagePublicInfo): boolean => {
      if (!stage.unlockAfterStageId) return true;
      return Boolean(progress.stages[stage.unlockAfterStageId]?.cleared);
    },
    [progress],
  );

  const resetProgress = useCallback(() => {
    setProgress(EMPTY_PROGRESS);
    try {
      localStorage.removeItem(STORAGE_PVE_PROGRESS);
    } catch {
      /* ignore */
    }
  }, []);

  return {
    meta,
    loading,
    progress,
    recordSummary,
    isStageUnlocked,
    resetProgress,
  };
}
