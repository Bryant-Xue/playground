/** 夜市抢铃的文字：动作记录、快捷语 */
import { bellCardLabel, type BellEvent } from './engine.js';

export const BELL_PHRASES = ['手速见真章！', '老板别看我', '我眼睛花了', '这都没人拍？', '下一把我全收', '铃铛要被拍坏了'] as const;
export const BELL_TAUNTS = ['手滑了吧？', '你慢了半拍', '看清楚再拍！', '下次让让我'] as const;

type NameOf = (id: string | null | undefined) => string;

export function describeBellEvent(e: BellEvent, nameOf: NameOf): string | null {
  switch (e.type) {
    case 'FLIPPED':
      return `${nameOf(e.playerId)} 翻出 ${bellCardLabel(e.card)}`;
    case 'RING_WON':
      return `🔔 ${nameOf(e.playerId)} ${e.reason === 'rush' ? '抢到了抢购' : '拍中对子'}，收走 ${e.count} 张${
        e.rivals.length ? `（${e.rivals.map((id) => `${nameOf(id)} 慢 ${e.lags?.[id] ?? Math.max(0, e.marginMs)} 毫秒`).join('、')}）` : ''
      }${e.reactionMs != null ? ` · 反应 ${e.reactionMs} 毫秒` : ''}`;
    case 'RING_WRONG':
      return `❌ ${nameOf(e.playerId)} ${e.reason === 'boss' ? '在老板眼皮底下乱拍' : '拍错了'}，罚给每人 1 张`;
    case 'PLAYER_OUT':
      return `${nameOf(e.playerId)} 的牌输光了，出局`;
    case 'AUTO_ACTION':
      return `${nameOf(e.playerId)} 超时，自动翻牌`;
    case 'PLAYER_LEFT':
      return `${nameOf(e.playerId)} 离开了`;
    case 'GAME_OVER':
      return e.winnerId
        ? `${nameOf(e.winnerId)} ${e.reason === 'time' ? `时间到时牌最多（${e.counts[e.winnerId]} 张）` : '收走了所有的牌'}，获胜！`
        : '对局结束';
    default:
      return null;
  }
}
