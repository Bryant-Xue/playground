import { COMMON_PHRASES, COMMON_TAUNTS, type GameId } from './core.js';
import { SWIM_PHRASES, SWIM_TAUNTS } from '../swim/text.js';
import { PIG_PHRASES, PIG_TAUNTS } from '../pig/text.js';
import { BELL_PHRASES, BELL_TAUNTS } from '../bell/text.js';
import { UNO_PHRASES, UNO_TAUNTS } from '../uno/text.js';

const EXTRA: Record<GameId, { phrases: readonly string[]; taunts: readonly string[] }> = {
  swim: { phrases: SWIM_PHRASES, taunts: SWIM_TAUNTS },
  pig: { phrases: PIG_PHRASES, taunts: PIG_TAUNTS },
  bell: { phrases: BELL_PHRASES, taunts: BELL_TAUNTS },
  uno: { phrases: UNO_PHRASES, taunts: UNO_TAUNTS },
};

/** 快捷语 / 吐槽列表（前后端共用同一顺序，网络上只传下标） */
export function phrasesFor(game: GameId): readonly string[] {
  return [...COMMON_PHRASES, ...EXTRA[game].phrases];
}
export function tauntsFor(game: GameId): readonly string[] {
  return [...COMMON_TAUNTS, ...EXTRA[game].taunts];
}
