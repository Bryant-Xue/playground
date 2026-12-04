import type { BellCard } from '@pt/shared';
import type { TutorialStep } from '../../components/Tutorial';
import { BellCardView } from './BellCardView';

const snack = (s: 'skewer' | 'dumpling' | 'haw' | 'tea', count: 1 | 2 | 3 | 4): BellCard => ({ id: `${s}${count}`, kind: 'snack', snack: s, count });
const RUSH: BellCard = { id: 'rush', kind: 'rush' };
const BOSS: BellCard = { id: 'boss', kind: 'boss' };
const Tag = ({ children, tone }: { children: string; tone: 'ok' | 'bad' }) => (
  <span className={`rounded-full px-2.5 py-1 text-sm font-black ${tone === 'ok' ? 'bg-ok text-[#06240f]' : 'bg-danger text-white'}`}>{children}</span>
);

export const BELL_TUTORIAL: TutorialStep[] = [
  {
    title: '目标：把牌都赢过来',
    art: (
      <div className="flex items-center gap-2">
        <BellCardView card={snack('skewer', 2)} width={50} />
        <BellCardView card={snack('tea', 3)} width={50} />
        <BellCardView card={snack('haw', 1)} width={50} />
        <span className="ml-2 text-4xl">🔔</span>
      </div>
    ),
    body: (
      <>
        <p>每人分到一叠面朝下的牌。大家轮流点「翻牌」，把最上面一张翻开放到自己面前。</p>
        <p>拍对铃就能把桌上所有翻开的牌收走。牌输光的人出局，最后留下的人赢；到时间上限时牌最多的人赢。</p>
      </>
    ),
  },
  {
    title: '看到对子就拍！',
    art: (
      <div className="flex items-center gap-2">
        <BellCardView card={snack('dumpling', 3)} width={52} />
        <BellCardView card={snack('tea', 1)} width={52} />
        <BellCardView card={snack('dumpling', 3)} width={52} />
        <Tag tone="ok">拍！</Tag>
      </div>
    ),
    body: (
      <>
        <p>只看每堆<b>最上面</b>一张。任意两堆一模一样——同一种小吃、同样的数量——马上拍中间的大铃铛。</p>
        <p>3 个饺子和 2 个饺子不算对子，3 个饺子和 3 个烤串也不算。</p>
      </>
    ),
  },
  {
    title: '抢购卡：直接拍',
    art: (
      <div className="flex items-center gap-3">
        <BellCardView card={RUSH} width={58} />
        <Tag tone="ok">先拍先得</Tag>
      </div>
    ),
    body: <p>翻出 🔔「抢购」时，不用找对子，谁先拍铃谁就收走全部明牌。</p>,
  },
  {
    title: '老板盯着：别乱拍',
    art: (
      <div className="flex items-center gap-2">
        <BellCardView card={snack('haw', 2)} width={48} />
        <BellCardView card={BOSS} width={48} />
        <BellCardView card={snack('haw', 2)} width={48} />
        <Tag tone="bad">不能拍</Tag>
      </div>
    ),
    body: (
      <>
        <p>只要桌上任何一堆最上面是 🧑‍🍳「老板盯着」，这时拍铃一律算错——哪怕旁边有对子。</p>
        <p>等有人把老板盖住（再翻一张）之后才能拍。</p>
      </>
    ),
  },
  {
    title: '拍错要罚',
    art: (
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="text-4xl">❌</span>
        <span className="text-sm text-white/80">拍错的人给其他每人各 1 张牌</span>
      </div>
    ),
    body: (
      <>
        <p>没有对子乱拍、或者老板盯着时拍，都要给其他每个人各一张牌。手快也要眼准。</p>
        <p>几个人几乎同时拍对时，服务器会按到达时间判先后，并补偿各自的网络延迟。</p>
      </>
    ),
  },
  {
    title: '操作与互动',
    art: (
      <div className="flex items-center gap-3 text-3xl">
        <span>⌨️</span>
        <span>🥚</span>
        <span>💬</span>
        <span>📜</span>
      </div>
    ),
    body: (
      <>
        <p>手机：点中间的大铃铛拍铃，点底部按钮翻牌。电脑：空格键拍铃，F 或回车翻牌。</p>
        <p>别人拍错了？点他头像扔个鸡蛋 🥚。左上角能看到每一次翻牌和抢铃的记录。随时点右上角「?」再看这页说明。</p>
      </>
    ),
  },
];
