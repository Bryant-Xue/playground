import { cardById, type Card } from '@pt/shared';
import type { TutorialStep } from '../../components/Tutorial';
import { CardBack, PlayingCard } from './PlayingCard';

const c = (id: string): Card => cardById(id)!;
const Row = ({ ids, size = 'sm' as const, badge }: { ids: string[]; size?: 'xs' | 'sm' | 'md'; badge?: string }) => (
  <div className="flex items-center gap-1.5">
    {ids.map((id, i) => (
      <PlayingCard key={id} card={c(id)} size={size} badge={i === ids.length - 1 ? badge : undefined} />
    ))}
  </div>
);
const Tag = ({ children, tone = 'accent' }: { children: string; tone?: 'accent' | 'warm' | 'danger' }) => (
  <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone === 'warm' ? 'bg-warm text-[#2a1600]' : tone === 'danger' ? 'bg-danger text-white' : 'bg-accent text-accent-ink'}`}>{children}</span>
);

export const SWIM_TUTORIAL: TutorialStep[] = [
  {
    title: '目标：活到最后',
    art: (
      <div className="flex flex-col items-center gap-2">
        <div className="text-5xl">🏊</div>
        <div className="flex gap-1 text-lg">❤️❤️❤️ → 🏊 → 💀</div>
      </div>
    ),
    body: (
      <>
        <p>每人有几条命（2–4 人 3 条，5–6 人 2 条，7–8 人 1 条）。每一轮分数<b>最低</b>的人丢一条命。</p>
        <p>命用完了先别慌——你会「下水游泳」🏊，再输一次才出局。最后留在场上的人赢。</p>
      </>
    ),
  },
  {
    title: '怎么算分',
    art: (
      <div className="flex flex-col items-center gap-3">
        <div className="flex items-center gap-3">
          <Row ids={['HA', 'HK', 'S7']} />
          <Tag>21 分</Tag>
        </div>
        <div className="flex items-center gap-3">
          <Row ids={['S8', 'H8', 'D8']} />
          <Tag tone="warm">30½</Tag>
        </div>
      </div>
    ),
    body: (
      <>
        <p>只算<b>同一种花色</b>的牌：A = 11，K Q J 10 = 10，其余按数字。取花色最大的那一组。</p>
        <p>上面第一手：♥A + ♥K = 21，♠7 不同花色不算。三张同点（如三张 8）算 30½。</p>
        <p>最高 31 分：同花色的 A + 两张 10 分牌。三张 A 叫「火」🔥，33 分。</p>
      </>
    ),
  },
  {
    title: '轮到你：换牌',
    art: (
      <div className="flex flex-col items-center gap-2">
        <div className="text-[11px] text-white/60">中间的明牌</div>
        <div className="flex gap-1.5">
          <PlayingCard card={c('HQ')} size="sm" selected />
          <PlayingCard card={c('C9')} size="sm" />
          <PlayingCard card={c('D7')} size="sm" />
        </div>
        <div className="text-lg">⇅</div>
        <div className="flex gap-1.5">
          <PlayingCard card={c('HA')} size="sm" />
          <PlayingCard card={c('HK')} size="sm" />
          <PlayingCard card={c('S7')} size="sm" selected badge="→31" />
        </div>
      </div>
    ),
    body: (
      <>
        <p>桌子中间有三张<b>明牌</b>。轮到你时，先点一张自己的手牌，再点一张中间的牌，两张就换过来了（先点中间的也行）。</p>
        <p>选中一张时，牌上会提示换完是多少分。也可以「<b>全换</b>」——三张一起换。</p>
      </>
    ),
  },
  {
    title: '过、敲门',
    art: (
      <div className="flex items-center gap-4">
        <div className="btn-secondary pointer-events-none">过</div>
        <div className="btn-warm pointer-events-none animate-knock">✊ 敲门</div>
      </div>
    ),
    body: (
      <>
        <p><b>过</b>：这手不换。一圈下来所有人都过，中间三张作废，翻开新的三张。</p>
        <p><b>敲门</b>：觉得自己分够高了就敲！其他每人<b>再走最后一手</b>，然后所有人亮牌。敲门要有底气——你敲完就不能再换了。</p>
        <p>每轮第一位行动的人不能直接敲门。</p>
      </>
    ),
  },
  {
    title: '31 和火：立刻亮牌',
    art: (
      <div className="flex flex-col items-center gap-3">
        <div className="flex items-center gap-3">
          <Row ids={['SA', 'SK', 'S10']} />
          <Tag tone="warm">31！</Tag>
        </div>
        <div className="flex items-center gap-3">
          <Row ids={['SA', 'HA', 'DA']} />
          <Tag tone="danger">🔥 火</Tag>
        </div>
      </div>
    ),
    body: (
      <>
        <p>谁手里凑到 31 分，马上亮牌，不用等敲门——这时分最低的人丢命。</p>
        <p>三张 A 是「火」：<b>除了他以外每个人</b>都丢一条命！（房主可以在设置里关掉火规则。）</p>
      </>
    ),
  },
  {
    title: '庄家的特权',
    art: (
      <div className="flex items-end gap-4">
        <div className="flex flex-col items-center gap-1">
          <div className="flex gap-1">
            <PlayingCard card={c('C8')} size="xs" />
            <PlayingCard card={c('DJ')} size="xs" />
            <PlayingCard card={c('S9')} size="xs" />
          </div>
          <span className="text-[11px] text-white/60">我看到的</span>
        </div>
        <span className="pb-4 text-lg">或</span>
        <div className="flex flex-col items-center gap-1">
          <div className="flex gap-1">
            <CardBack size="xs" />
            <CardBack size="xs" />
            <CardBack size="xs" />
          </div>
          <span className="text-[11px] text-white/60">另一手（盲换）</span>
        </div>
      </div>
    ),
    body: (
      <>
        <p>每轮有一位庄家（头像上的「庄」），轮流坐。庄家拿到两手牌，只能看其中一手：</p>
        <p>觉得这手不错就<b>留下</b>，另一手翻开当中间的明牌；不满意就<b>换成没看过的那一手</b>，原来那手翻到中间。</p>
      </>
    ),
  },
  {
    title: '社交与小技巧',
    art: (
      <div className="flex items-center gap-3 text-3xl">
        <span>🌹</span>
        <span>🍅</span>
        <span>💬</span>
        <span>📜</span>
      </div>
    ),
    body: (
      <>
        <p>点别人头像可以吐槽、扔道具；左上角是动作和聊天记录，忘了谁换走了什么就点开看看。</p>
        <p>小技巧：别人从中间拿走的牌是公开的——他拿了红心，就别指望红心会回到中间了。</p>
        <p>这页说明随时可以点右上角的「?」再看一遍。</p>
      </>
    ),
  },
];
