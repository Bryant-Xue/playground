/**
 * UNO 纸牌的文字：动作记录、快捷语、吐槽。
 */
import { UNO_COLOR_NAME, unoCardLabel } from './cards.js';
import type { UnoEvent } from './engine.js';

export const UNO_PHRASES = [
  'UNO！还剩最后一张！',
  '别给我叠 +2 啊 😭',
  '反转一下节奏！',
  '我要换颜色咯 🎨',
  '手牌怎么越摸越多…',
  '快看谁快出完了！',
] as const;

export const UNO_TAUNTS = ['吃我一张 +4！', '别想跑，跳过你', '你是不是只剩一张了？', '换色针对你 👀'] as const;

type NameOf = (id: string | null | undefined) => string;

export function describeUnoEvent(event: UnoEvent, nameOf: NameOf): string | null {
  switch (event.type) {
    case 'GAME_STARTED':
      if (!event.firstCard) return null;
      return `开局翻出 ${unoCardLabel(event.firstCard)}（当前${UNO_COLOR_NAME[event.activeColor]}色），由 ${nameOf(event.firstPlayerId)} 先手`;
    case 'CARD_PLAYED': {
      const extra = event.pendingDraw > 0 ? `，累计罚抽 +${event.pendingDraw}` : '';
      return `${nameOf(event.playerId)} 打出 ${unoCardLabel(event.card)}${extra}`;
    }
    case 'PLAYER_SKIPPED':
      return `${nameOf(event.targetId)} 被跳过一回合`;
    case 'DIRECTION_REVERSED':
      return event.actedAsSkip
        ? `${nameOf(event.byId)} 反转方向（两人局等效跳过，继续行动）`
        : `${nameOf(event.byId)} 反转出牌方向（${event.direction === 1 ? '顺时针' : '逆时针'}）`;
    case 'DREW_CARDS':
      return event.forced
        ? `${nameOf(event.playerId)} 罚摸 ${event.count} 张牌`
        : `${nameOf(event.playerId)} 摸了 ${event.count} 张牌`;
    case 'DECK_RECYCLED':
      return `牌堆摸空，弃牌堆 ${event.count} 张重新洗入`;
    case 'UNO_CALLED':
      return `${nameOf(event.playerId)} 高喊 UNO！（仅剩 1 张）`;
    case 'AUTO_ACTION':
      return `${nameOf(event.playerId)} 超时，自动摸牌`;
    case 'PLAYER_LEFT':
      return `${nameOf(event.playerId)} 离开了牌桌`;
    case 'GAME_OVER':
      return event.winnerId ? `${nameOf(event.winnerId)} 率先出完手牌，获胜！` : '对局结束';
    default:
      return null;
  }
}
