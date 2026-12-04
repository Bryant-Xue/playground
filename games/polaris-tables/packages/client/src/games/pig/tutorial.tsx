import type { TutorialStep } from '../../components/Tutorial';
import { Dice3D } from './Dice3D';

const Pill = ({ children, tone = 'accent' }: { children: string; tone?: 'accent' | 'warm' | 'danger' }) => (
  <span className={`rounded-full px-2.5 py-1 text-sm font-black ${tone === 'warm' ? 'bg-warm text-[#2a1600]' : tone === 'danger' ? 'bg-danger text-white' : 'bg-accent text-accent-ink'}`}>{children}</span>
);

export const PIG_TUTORIAL: TutorialStep[] = [
  {
    title: '目标：先攒够分',
    art: (
      <div className="w-56 space-y-2">
        {[
          ['🐷', 78],
          ['🐽', 52],
          ['🐖', 30],
        ].map(([e, v]) => (
          <div key={String(e)} className="relative h-5 rounded-full bg-black/30">
            <div className="absolute inset-y-0 left-0 rounded-full bg-accent/70" style={{ width: `${v}%` }} />
            <span className="absolute top-1/2 -translate-y-1/2 text-base" style={{ left: `calc(${v}% - 10px)` }}>
              {e}
            </span>
            <span className="absolute right-1 top-1/2 -translate-y-1/2 text-[10px]">🏁</span>
          </div>
        ))}
      </div>
    ),
    body: (
      <>
        <p>每人一条跑道，小猪的位置就是你的总分。谁先存到目标分（2–4 人 100 分，5–6 人 75 分，7–8 人 50 分）就进入最后一轮。</p>
      </>
    ),
  },
  {
    title: '轮到你：一直掷',
    art: (
      <div className="flex items-center gap-3">
        <Dice3D initial={4} size={52} />
        <Dice3D initial={6} size={52} />
        <Dice3D initial={3} size={52} />
        <span className="text-2xl">=</span>
        <Pill tone="warm">13</Pill>
      </div>
    ),
    body: (
      <>
        <p>轮到你时可以一直掷骰子，点数会累加成「本回合分」。</p>
        <p>想停就点 <b>💰 收手</b>，本回合分存进总分，换下一位。</p>
      </>
    ),
  },
  {
    title: '掷出 1 就白干',
    art: (
      <div className="flex items-center gap-3">
        <Pill tone="warm">17</Pill>
        <span className="text-xl">+</span>
        <Dice3D initial={1} size={60} bad />
        <span className="text-xl">=</span>
        <Pill tone="danger">0</Pill>
      </div>
    ),
    body: (
      <>
        <p>骰子上的 1 是个猪鼻子 🐽：掷出来，<b>本回合攒的分全没了</b>，回合直接结束。</p>
        <p>每一掷都有 1/6 的概率爆掉——攒得越多越心疼。见好就收，还是再赌一把？</p>
      </>
    ),
  },
  {
    title: '双骰模式（可选）',
    art: (
      <div className="flex flex-col items-center gap-2">
        <div className="flex items-center gap-2">
          <Dice3D initial={1} size={44} bad />
          <Dice3D initial={5} size={44} />
          <span className="text-sm text-white/70">本回合清零</span>
        </div>
        <div className="flex items-center gap-2">
          <Dice3D initial={1} size={44} bad />
          <Dice3D initial={1} size={44} bad />
          <span className="text-sm font-bold text-danger">总分清零！</span>
        </div>
      </div>
    ),
    body: (
      <>
        <p>房主可以选「双骰」：一次掷两颗，分涨得快，但任何一颗是 1 本回合就清零。</p>
        <p>两颗都是 1（蛇眼）更惨：<b>总分也清零</b>。</p>
      </>
    ),
  },
  {
    title: '最后一轮',
    art: (
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="text-4xl">🏁</span>
        <span className="text-sm text-white/80">有人到达目标 → 其他人各剩一回合</span>
      </div>
    ),
    body: (
      <>
        <p>有人存到目标分后，其他每个人还有<b>最后一回合</b>可以追。最后总分最高的人赢；同分时先到终点的人赢。</p>
        <p>所以落后的人在最后一回合要一直掷，直到超过领先者。</p>
      </>
    ),
  },
  {
    title: '社交与小技巧',
    art: (
      <div className="flex items-center gap-3 text-3xl">
        <span>🍅</span>
        <span>👍</span>
        <span>💬</span>
        <span>📜</span>
      </div>
    ),
    body: (
      <>
        <p>别人贪心爆掉了？点他头像扔个番茄 🍅。左上角能看到每一掷的记录和聊天。</p>
        <p>经验：单骰一回合攒 20 分左右收手比较稳；落后很多就得贪一点。</p>
        <p>这页说明随时可以点右上角的「?」再看一遍。</p>
      </>
    ),
  },
];
