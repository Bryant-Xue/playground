/** 贪心猪的文字：动作记录、快捷语 */
import type { PigEvent } from './engine.js';

export const PIG_PHRASES = ['再掷一次！', '收手吧，见好就收', '猪队友来了 🐷', '我的骰子在发烫', '求求了别是 1', '这把赌一把！'] as const;
export const PIG_TAUNTS = ['贪心了吧？', '接着掷啊', '掷出 1 吧 🙏', '你这是猪运气'] as const;

type NameOf = (id: string | null | undefined) => string;
const FACE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

export function diceText(dice: number[]): string {
  return dice.map((d) => `${FACE[d] ?? ''}${d}`).join(' ');
}

export function describePigEvent(event: PigEvent, nameOf: NameOf): string | null {
  switch (event.type) {
    case 'ROLLED':
      if (event.outcome === 'wipe') return `${nameOf(event.playerId)} 掷出蛇眼 ${diceText(event.dice)}！总分清零`;
      if (event.outcome === 'bust') return `${nameOf(event.playerId)} 掷出 ${diceText(event.dice)}，本回合白干`;
      return `${nameOf(event.playerId)} 掷出 ${diceText(event.dice)}，本回合 ${event.turnTotal} 分`;
    case 'HELD':
      return `${nameOf(event.playerId)} 收手，存下 ${event.gained} 分（总分 ${event.score}）`;
    case 'FINAL_ROUND':
      return `${nameOf(event.triggerId)} 达到目标（${event.score} 分）！其他人各剩最后一回合`;
    case 'AUTO_ACTION':
      return `${nameOf(event.playerId)} 超时，自动${event.action === 'hold' ? '收手' : '掷骰'}`;
    case 'PLAYER_LEFT':
      return `${nameOf(event.playerId)} 离开了`;
    case 'GAME_OVER':
      return event.winnerId ? `${nameOf(event.winnerId)} 以 ${event.scores[event.winnerId]} 分获胜！` : '对局结束';
    default:
      return null;
  }
}
