/**
 * 图文玩法说明：第一次打开网站时自动弹出，之后随时可以从首页「图文玩法说明」
 * 或对局页顶部的「?」按钮再次打开（openTutorial()）。
 */

import React, { useEffect, useRef, useState } from 'react';
import type { Card, Rank, Suit } from '@bluff-cards/shared';
import { CardFace } from './PlayingCard';

const SEEN_KEY = 'bluff-cards:tutorial-seen';
const OPEN_EVENT = 'bluff-cards:open-tutorial';

/** 在任何地方打开玩法说明 */
export function openTutorial(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

function card(rank: Rank | null, suit: Suit, kind: Card['kind'] = 'normal'): Card {
  return { id: `${kind}-${rank}-${suit}`, deck: 0, kind, rank, copy: 0, suit };
}

function Back({ width = 40, tilt = 0 }: { width?: number; tilt?: number }): React.ReactElement {
  return (
    <div
      className="playing-card-back rounded-md border-2 border-white/80 shadow-card"
      style={{ width, height: Math.round(width * 1.4), transform: `rotate(${tilt}deg)` }}
    />
  );
}

function Bubble({ children, tone = 'gold' }: { children: React.ReactNode; tone?: 'gold' | 'red' | 'green' }): React.ReactElement {
  const cls =
    tone === 'red'
      ? 'bg-red-500 text-white'
      : tone === 'green'
        ? 'bg-emerald-400 text-emerald-950'
        : 'bg-gold-400 text-ink-900';
  return <span className={`rounded-full px-2.5 py-1 text-xs font-bold shadow ${cls}`}>{children}</span>;
}

interface Step {
  title: string;
  art: React.ReactNode;
  body: React.ReactNode;
}

const STEPS: Step[] = [
  {
    title: '目标：先出完手牌',
    art: (
      <div className="flex items-end gap-1">
        {[-12, -6, 0, 6, 12].map((t, i) => (
          <Back key={i} width={38} tilt={t} />
        ))}
        <span className="ml-3 text-3xl">→ 🏆</span>
      </div>
    ),
    body: (
      <>
        <p>开局每人分到一手牌。谁先把手牌出完、而且最后一手没被揭穿，谁就赢。</p>
        <p>出牌时牌面朝下——别人看不到你出的是什么，只能听你「说」。</p>
      </>
    ),
  },
  {
    title: '出牌：扣下牌，报个点数',
    art: (
      <div className="flex flex-col items-center gap-3">
        <div className="flex gap-1">
          <Back width={40} tilt={-6} />
          <Back width={40} />
          <Back width={40} tilt={6} />
        </div>
        <Bubble>「三张 7！」</Bubble>
      </div>
    ),
    body: (
      <>
        <p>每一回合由起手的人定一个点数，本回合所有人都只能报这个点数。</p>
        <p>出牌时扣下任意张手牌，说「这些都是 7」——<b>可以说真话，也可以掺假牌，甚至全是假的</b>。</p>
        <p>跟牌的人也可以选择「不出」。</p>
      </>
    ),
  },
  {
    title: '大小王是万能牌',
    art: (
      <div className="flex items-center gap-2">
        <CardFace card={card(null, 'joker', 'small')} width={46} />
        <CardFace card={card(null, 'joker', 'big')} width={46} />
        <span className="text-xl">=</span>
        <CardFace card={card('7', 'heart')} width={46} />
        <span className="text-sm text-white/70">任何点数</span>
      </div>
    ),
    body: <p>大王、小王可以当成任何点数，跟着真牌一起出，宣称照样成立。</p>,
  },
  {
    title: '揭牌：抢答质疑',
    art: (
      <div className="flex flex-col items-center gap-2">
        <Bubble tone="red">揭！</Bubble>
        <div className="flex gap-1">
          <CardFace card={card('7', 'spade')} width={40} />
          <CardFace card={card('7', 'heart')} width={40} />
          <CardFace card={card('K', 'club')} width={40} />
        </div>
        <span className="text-xs text-white/70">有一张不是 7 —— 说谎！</span>
      </div>
    ),
    body: (
      <>
        <p>有人出牌后，其他人可以抢先点「揭牌」。翻开后只要有一张不符合宣称，就算说谎。</p>
        <p>出牌者的下家如果直接跟牌，就等于认了上一手，上一手不能再揭。</p>
      </>
    ),
  },
  {
    title: '谁收牌堆？',
    art: (
      <div className="flex items-center gap-4 text-center text-xs">
        <div className="flex flex-col items-center gap-1">
          <Bubble tone="red">说谎</Bubble>
          <span className="text-white/75">出牌的人收走<br />整个牌堆</span>
        </div>
        <div className="flex flex-col items-center gap-1">
          <Bubble tone="green">属实</Bubble>
          <span className="text-white/75">揭牌的人收走<br />整个牌堆</span>
        </div>
      </div>
    ),
    body: (
      <>
        <p>揭穿了：说谎的人把桌上所有牌收进手里，揭牌的人起手新回合。</p>
        <p>揭错了：揭牌的人自己收走整个牌堆，出牌的人起手。所以没把握别乱揭！</p>
        <p>如果除了最后出牌的人以外都「不出」，牌堆作废，由他重新起手。</p>
      </>
    ),
  },
  {
    title: '电脑玩家与互动',
    art: (
      <div className="flex items-center gap-3 text-3xl">
        <span>🤖</span>
        <span>🐳</span>
        <span>🌹</span>
        <span>🍅</span>
      </div>
    ),
    body: (
      <>
        <p>房主可以加入不同难度的电脑玩家；还可以点别人头像吐槽、扔道具。</p>
        <p>这页说明随时可以从首页或对局页右上角的「?」再看一遍。</p>
      </>
    ),
  },
];

export function Tutorial(): React.ReactElement | null {
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const touchX = useRef<number | null>(null);

  useEffect(() => {
    let seen = false;
    try {
      seen = window.localStorage.getItem(SEEN_KEY) === '1';
    } catch {
      /* 隐私模式 */
    }
    if (!seen) setOpen(true);
    const onOpen = () => {
      setI(0);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  if (!open) return null;
  const step = STEPS[i]!;
  const last = i === STEPS.length - 1;
  const go = (d: number) => setI((x) => Math.max(0, Math.min(STEPS.length - 1, x + d)));
  const close = () => {
    try {
      window.localStorage.setItem(SEEN_KEY, '1');
    } catch {
      /* 忽略 */
    }
    setOpen(false);
    setI(0);
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="吹牛扑克玩法说明" data-testid="tutorial">
      <button type="button" aria-label="关闭" className="absolute inset-0 animate-fade-in bg-black/65 backdrop-blur-sm" onClick={close} />
      <div
        className="relative z-10 flex max-h-[94vh] w-full max-w-sm animate-pop-in flex-col overflow-hidden rounded-3xl border border-white/12 bg-felt-900/95 shadow-2xl"
        onTouchStart={(e) => (touchX.current = e.touches[0]?.clientX ?? null)}
        onTouchEnd={(e) => {
          if (touchX.current === null) return;
          const dx = (e.changedTouches[0]?.clientX ?? 0) - touchX.current;
          if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
          touchX.current = null;
        }}
      >
        <div className="flex items-center justify-between px-4 pt-3">
          <span className="text-xs font-semibold text-white/50">
            吹牛扑克 · 玩法 {i + 1}/{STEPS.length}
          </span>
          <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={close} data-testid="tutorial-skip">
            跳过
          </button>
        </div>
        <div key={`art-${i}`} className="felt-table mx-4 mt-2 flex h-[170px] shrink-0 items-center justify-center overflow-hidden rounded-2xl">
          <div className="animate-pop-in">{step.art}</div>
        </div>
        <div key={`body-${i}`} className="min-h-0 flex-1 overflow-y-auto px-5 pb-2 pt-3">
          <h3 className="mb-1.5 animate-slide-up text-lg font-bold text-gold-400">{step.title}</h3>
          <div className="animate-slide-up space-y-1.5 text-[14px] leading-relaxed text-white/80">{step.body}</div>
        </div>
        <div className="flex items-center gap-2 px-4 pb-4 pt-2">
          <button type="button" className="btn-secondary" disabled={i === 0} onClick={() => go(-1)}>
            上一步
          </button>
          <div className="flex flex-1 justify-center gap-1.5">
            {STEPS.map((_, k) => (
              <button
                type="button"
                key={k}
                aria-label={`第 ${k + 1} 页`}
                className={`h-2 rounded-full transition-all ${k === i ? 'w-5 bg-gold-400' : 'w-2 bg-white/25'}`}
                onClick={() => setI(k)}
              />
            ))}
          </div>
          <button type="button" className="btn-primary" onClick={() => (last ? close() : go(1))} data-testid="tutorial-next">
            {last ? '开玩！' : '下一步'}
          </button>
        </div>
      </div>
    </div>
  );
}
