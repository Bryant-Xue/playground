import type { UnoCard as UnoCardData } from '@pt/shared';
import type { TutorialStep } from '../../components/Tutorial';
import { UnoCard } from './UnoCard';

const sample = (id: string, color: 'red' | 'blue' | 'green' | 'yellow', value: '7' | 'skip' | 'reverse' | 'draw2'): UnoCardData => ({
  id,
  type: 'color',
  color,
  value,
});

const wild = (id: string, wildType: 'wild' | 'wild_draw4'): UnoCardData => ({
  id,
  type: 'wild',
  wildType,
  chosenColor: null,
});

export const UNO_TUTORIAL: TutorialStep[] = [
  {
    title: '目标：最先出完手牌',
    art: (
      <div className="flex items-center gap-2">
        <UnoCard card={sample('t1', 'red', '7')} width={50} />
        <UnoCard card={sample('t2', 'blue', '7')} width={50} />
        <UnoCard card={wild('t3', 'wild')} width={50} />
      </div>
    ),
    body: (
      <>
        <p>每人开局发 <b>7 张牌</b>（房主可调 5 / 7 / 9 张）。轮到你时，打出与桌面顶部<b>同颜色</b>或<b>同数字/功能</b>的牌。</p>
        <p>手里没有可出的牌时，点桌上的牌堆摸一张。谁先把所有手牌出光，立刻获胜！</p>
      </>
    ),
  },
  {
    title: '功能牌与节奏反转',
    art: (
      <div className="flex items-center gap-2">
        <UnoCard card={sample('t4', 'green', 'skip')} width={48} />
        <UnoCard card={sample('t5', 'yellow', 'reverse')} width={48} />
        <UnoCard card={sample('t6', 'red', 'draw2')} width={48} />
      </div>
    ),
    body: (
      <>
        <p><b>⊘ 跳过</b>：让下家跳过本回合。<b>⇄ 反转</b>：反转出牌顺序（2 人局中等效于跳过，自己继续出牌）。</p>
        <p><b>+2</b>：让下家罚摸 2 张牌并跳过回合；若开启「叠加」，下家可以用 +2 或 +4 继续把罚牌甩给下一位！</p>
      </>
    ),
  },
  {
    title: '万能牌与变色',
    art: (
      <div className="flex items-center gap-3">
        <UnoCard card={wild('t7', 'wild')} width={52} />
        <UnoCard card={wild('t8', 'wild_draw4')} width={52} />
      </div>
    ),
    body: (
      <>
        <p><b>★ 变色牌</b>与 <b>+4 万能牌</b>随时可出，点击后在牌面上方选择想要切换的新颜色即可。</p>
        <p>当只剩最后 1 张手牌时，牌桌会自动高喊 <b>UNO!</b> 提醒全场，小心大家集火针对你哦。</p>
      </>
    ),
  },
];
