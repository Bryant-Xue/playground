/**
 * 游泳31 的文字：动作记录、快捷语。前端动作记录和 AI 大模型玩家看到的历史都用这里的句子。
 */
import { cardLabel, scoreLabel } from './cards.js';
import type { SwimEvent } from './engine.js';

export const SWIM_PHRASES = [
  '我要敲门了哦',
  '中间这牌谁要啊',
  '别换我想要的牌！',
  '游泳池欢迎你 🏊',
  '31！拿来吧你',
  '稳住，我能苟',
] as const;

export const SWIM_TAUNTS = ['你分数肯定最低', '敢不敢敲门？', '下水吧你 🏊', '我看穿你了'] as const;

type NameOf = (id: string | null | undefined) => string;

export function describeSwimEvent(event: SwimEvent, nameOf: NameOf): string | null {
  switch (event.type) {
    case 'ROUND_STARTED':
      return `第 ${event.round} 轮开始，${nameOf(event.dealerId)} 坐庄`;
    case 'DEALER_CHOSE':
      return event.swapped
        ? `${nameOf(event.playerId)} 换了另一手牌，原手牌翻到中间：${event.middle.map(cardLabel).join(' ')}`
        : `${nameOf(event.playerId)} 留下手牌，中间翻开：${event.middle.map(cardLabel).join(' ')}`;
    case 'SWAPPED':
      return `${nameOf(event.playerId)} 用 ${cardLabel(event.gave)} 换走 ${cardLabel(event.took)}`;
    case 'SWAPPED_ALL':
      return `${nameOf(event.playerId)} 三张全换，放下 ${event.gave.map(cardLabel).join(' ')}`;
    case 'PASSED':
      return `${nameOf(event.playerId)} 过`;
    case 'MIDDLE_REFRESHED':
      return `一圈都过，中间换成新的三张：${event.middle.map(cardLabel).join(' ')}`;
    case 'KNOCKED':
      return `${nameOf(event.playerId)} 敲门！其他人各剩最后一手`;
    case 'AUTO_ACTION':
      return `${nameOf(event.playerId)} 超时，自动操作`;
    case 'SHOWDOWN': {
      const s = event.showdown;
      const head =
        s.reason === 'fire'
          ? `${nameOf(s.triggerId)} 三张 A——火！`
          : s.reason === 'thirtyone'
            ? `${nameOf(s.triggerId)} 凑到 31，立即亮牌`
            : '亮牌';
      const scores = Object.entries(s.scores)
        .map(([id, v]) => `${nameOf(id)} ${scoreLabel(v)}`)
        .join('，');
      const lost = s.losers.map(nameOf).join('、');
      const tail = [
        s.losers.length ? `${lost} 丢命` : '',
        s.nowSwimming.length ? `${s.nowSwimming.map(nameOf).join('、')} 下水游泳` : '',
        s.eliminated.length ? `${s.eliminated.map(nameOf).join('、')} 出局` : '',
        s.spared ? '所有人都要出局，这轮作废，大家接着游' : '',
      ]
        .filter(Boolean)
        .join('；');
      return `${head}：${scores}。${tail}`;
    }
    case 'PLAYER_LEFT':
      return `${nameOf(event.playerId)} 离开了牌桌`;
    case 'GAME_OVER':
      return event.winnerId ? `${nameOf(event.winnerId)} 坚持到最后，获胜！` : '对局结束';
    default:
      return null;
  }
}
