/**
 * UNO 纸牌放在统一 Polaris 牌桌上：
 *  - 座位：统一 .seat-cards 剩余张数角标、剩 1 张时闪烁金色 UNO! 徽章、跳过 / 反转 / +2/+4 印章
 *  - 桌面中央：摸牌堆（轮到你可点摸牌）+ 弃牌堆（自然微旋转叠放）+ 当前花色与方向环
 *  - 底部操作区：顶栏状态与手牌数 → 手牌区（点选抬起，再点或按「出牌」打出）→ 底部触控操作栏
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  UNO_COLORS,
  UNO_COLOR_NAME,
  unoCardLabel,
  type UnoCard as UnoCardData,
  type UnoColor,
  type UnoView,
} from '@pt/shared';
import { audio } from '../../lib/audio';
import { buzz } from '../../lib/haptics';
import { useGameEvents, useStore, type GameEvent } from '../../state/store';
import { useTableFx, type SeatInfo } from '../../components/TableStage';
import { flyBetween, seatEl } from '../../components/fly';
import { UNO_COLOR_HEX, UnoCard, UnoCardBack, unoCardHtml } from './UnoCard';

interface UnoCtxValue {
  selectedId: string | null;
  setSelectedId(id: string | null): void;
  busy: boolean;
  send(action: Record<string, unknown>): Promise<void>;
}

const UnoCtx = createContext<UnoCtxValue | null>(null);
const useUno = () => useContext(UnoCtx)!;

export function UnoProvider({ children }: { children: ReactNode }) {
  const { view, act } = useStore();
  const v = view as UnoView;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSelectedId(null);
  }, [v.version]);

  const send = async (action: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    buzz();
    await act(action);
    setBusy(false);
  };

  return <UnoCtx.Provider value={{ selectedId, setSelectedId, busy, send }}>{children}</UnoCtx.Provider>;
}

export function unoSeatInfo(raw: unknown): Record<string, Partial<SeatInfo>> {
  const v = raw as UnoView;
  const out: Record<string, Partial<SeatInfo>> = {};
  const remaining = v.deadline ? v.deadline - v.serverNow : 0;
  for (const s of v.seats) {
    const isUno = !s.left && s.handCount === 1 && v.phase === 'TURN';
    out[s.id] = {
      out: s.left,
      isCurrent: v.currentId === s.id && v.phase === 'TURN',
      isWinner: v.winnerId === s.id,
      flag: v.pendingDraw > 0 ? `应对 +${v.pendingDraw}` : '出牌中',
      timer: { remainingMs: remaining, totalMs: v.config.turnSeconds * 1000, key: `${v.version}-${v.currentId}` },
      meta: s.left ? (
        <span className="seat-tag tag-muted">离开</span>
      ) : (
        <>
          <span className="seat-cards" aria-label={`剩余 ${s.handCount} 张牌`}>
            <span className="seat-cards-icon" />
            {s.handCount}
          </span>
          {isUno && <span className="seat-tag uno-seat-badge">UNO!</span>}
        </>
      ),
    };
  }
  return out;
}

export function UnoCenter() {
  const { view: raw, me } = useStore();
  const v = raw as UnoView;
  const { busy, send } = useUno();
  const fx = useTableFx();

  useGameEvents((e: GameEvent) => {
    switch (e.type) {
      case 'GAME_STARTED':
        audio.play('deal');
        break;
      case 'CARD_PLAYED': {
        const card = e.card as UnoCardData;
        const pid = e.playerId as string;
        audio.play(card.type === 'wild' ? 'thirtyone' : 'throw');
        const from = pid === me ? (document.querySelector(`[data-uno-card="${card.id}"]`) ?? document.querySelector('[data-uno-hand]')) : seatEl(pid);
        const to = document.querySelector('[data-uno-discard]');
        flyBetween(from, to, unoCardHtml(card, 46), { duration: 340, arc: 24, className: 'fly-card' });
        if (card.type === 'wild') {
          fx.stamp(pid, card.wildType === 'wild_draw4' ? `+4 ${UNO_COLOR_NAME[card.chosenColor ?? 'red']}` : `变${UNO_COLOR_NAME[card.chosenColor ?? 'red']}`, 'gold', 1500);
        } else if (card.value === 'draw2') {
          fx.stamp(pid, '+2!', 'danger', 1400);
        }
        break;
      }
      case 'PLAYER_SKIPPED':
        audio.play('pass');
        fx.stamp(e.targetId as string, '跳过', 'muted', 1400);
        break;
      case 'DIRECTION_REVERSED':
        audio.play('swap');
        fx.stamp(e.byId as string, e.actedAsSkip ? '反转·连出!' : '反转 ⇄', 'gold', 1400);
        break;
      case 'DREW_CARDS': {
        const pid = e.playerId as string;
        const count = e.count as number;
        audio.play(e.forced ? 'lifeLost' : 'flip');
        const from = document.querySelector('[data-uno-draw]');
        const to = pid === me ? document.querySelector('[data-uno-hand]') : seatEl(pid);
        flyBetween(from, to, unoCardHtml(null, 42), { duration: 320, arc: 20, className: 'fly-card' });
        if (e.forced) {
          fx.stamp(pid, `+${count} 张`, 'danger', 1500);
          fx.plus(pid, count);
        } else {
          fx.stamp(pid, '摸牌', 'muted', 1100);
        }
        break;
      }
      case 'UNO_CALLED':
        audio.play('knock');
        fx.stamp(e.playerId as string, 'UNO!', 'gold', 2000);
        buzz([30, 50, 30]);
        break;
      case 'DECK_RECYCLED':
        audio.play('refresh');
        break;
      case 'GAME_OVER':
        audio.play(e.winnerId === me ? 'win' : 'lose');
        break;
    }
  });

  const colorInfo = UNO_COLOR_HEX[v.activeColor];
  const mustDraw = v.canAct && v.playableIds.length === 0;
  const recent = v.recentDiscard.length ? v.recentDiscard : [v.topCard];

  return (
    <div className="flex flex-col items-center gap-2.5">
      {/* 当前花色 + 方向指示 */}
      <div className="uno-meta-bar">
        <span className="uno-color-pill" style={{ '--uno-c': colorInfo.main, '--uno-glow': colorInfo.glow } as React.CSSProperties}>
          <i className="uno-color-dot" />
          <span>{colorInfo.label}</span>
        </span>
        <span className={`uno-dir-pill ${v.direction === 1 ? 'is-cw' : 'is-ccw'}`} title={v.direction === 1 ? '顺时针出牌' : '逆时针出牌'}>
          <span className="uno-dir-arrow">{v.direction === 1 ? '↻' : '↺'}</span>
          <span>{v.direction === 1 ? '顺时针' : '逆时针'}</span>
        </span>
        {v.pendingDraw > 0 && <span className="uno-penalty-pill">罚抽 +{v.pendingDraw}</span>}
      </div>

      {/* 摸牌堆 + 弃牌堆 */}
      <div className="flex items-center gap-5 sm:gap-7">
        <button
          type="button"
          data-uno-draw
          disabled={!v.canAct || busy}
          onClick={() => void send({ type: 'draw' })}
          aria-label={v.pendingDraw > 0 ? `罚摸 ${v.pendingDraw} 张牌` : '摸一张牌'}
          className={`uno-pile-btn ${mustDraw ? 'is-urge' : v.canAct ? 'is-ready' : ''}`}
        >
          <div className="relative">
            <div className="uno-stack-layer uno-stack-2" />
            <div className="uno-stack-layer uno-stack-1" />
            <UnoCardBack width={60} />
            <span className="uno-pile-count">{v.drawPileCount}</span>
          </div>
          <span className="uno-pile-label">
            {v.canAct ? (v.pendingDraw > 0 ? `摸 +${v.pendingDraw}` : '摸牌') : '牌堆'}
          </span>
        </button>

        <div
          data-uno-discard
          className="uno-discard-wrap"
          style={{ '--uno-glow': colorInfo.glow } as React.CSSProperties}
          aria-label={`当前弃牌：${unoCardLabel(v.topCard)}`}
        >
          <div className="relative flex items-center justify-center" style={{ width: 66, height: 92 }}>
            {recent.map((c, idx) => {
              const isTop = idx === recent.length - 1;
              const rot = isTop ? 0 : idx === 0 ? -9 : 7;
              const shiftX = isTop ? 0 : idx === 0 ? -5 : 4;
              return (
                <div
                  key={c.id}
                  className="absolute transition-transform duration-200"
                  style={{
                    transform: `translateX(${shiftX}px) rotate(${rot}deg)`,
                    opacity: isTop ? 1 : 0.65,
                    zIndex: idx + 1,
                  }}
                >
                  <UnoCard card={c} width={62} />
                </div>
              );
            })}
          </div>
          <span className="uno-pile-label">弃牌堆</span>
        </div>
      </div>
    </div>
  );
}

export function UnoDock() {
  const { view: raw, me } = useStore();
  const v = raw as UnoView;
  const { selectedId, setSelectedId, busy, send } = useUno();
  const mine = v.seats.find((s) => s.id === me);

  useEffect(() => {
    if (v.canAct && v.phase === 'TURN') {
      audio.play('yourTurn');
      buzz([20, 40, 20]);
    }
  }, [v.canAct, v.turnCount, v.currentId, v.phase]);

  if (v.phase === 'GAME_OVER') return null;
  if (!mine || mine.left) {
    return <div className="py-4 text-center text-sm text-white/60">{mine?.left ? '你已离开牌桌' : '你在观战'}</div>;
  }

  const playableSet = new Set(v.playableIds);
  const selectedCard = v.myHand.find((c) => c.id === selectedId && playableSet.has(c.id)) ?? null;
  const compact = v.myHand.length > 9;
  const cardWidth = compact ? 50 : v.myHand.length > 6 ? 56 : 62;
  const colorLabel = UNO_COLOR_NAME[v.activeColor];

  const onClickCard = (card: UnoCardData) => {
    if (!v.canAct || busy || !playableSet.has(card.id)) return;
    if (selectedCard?.id === card.id) {
      if (card.type === 'wild') {
        setSelectedId(null);
      } else {
        setSelectedId(null);
        void send({ type: 'play', cardId: card.id });
      }
      return;
    }
    audio.play('select');
    setSelectedId(card.id);
  };

  const onChooseColor = (color: UnoColor) => {
    if (!selectedCard || selectedCard.type !== 'wild' || !v.canAct || busy) return;
    const cardId = selectedCard.id;
    setSelectedId(null);
    void send({ type: 'play', cardId, chosenColor: color });
  };

  const dockHint = !v.canAct
    ? '你的手牌'
    : v.pendingDraw > 0
      ? v.playableIds.length > 0
        ? `轮到你：选牌叠加，或罚抽 +${v.pendingDraw}`
        : `轮到你：必须罚抽 +${v.pendingDraw} 张牌`
      : selectedCard
        ? selectedCard.type === 'wild'
          ? '选择要变的目标颜色'
          : `已选 ${unoCardLabel(selectedCard)}，再点一次或按「出牌」`
        : v.playableIds.length > 0
          ? `轮到你：当前${colorLabel}色，点高亮牌出牌`
          : '无牌可出，请摸一张牌';

  return (
    <div className="space-y-2">
      {/* 统一顶栏：提示 + 手牌张数 chip */}
      <div className="flex items-center justify-between px-1">
        <span className="text-xs text-white/65" data-testid="status">
          {dockHint}
        </span>
        <span className="chip font-card text-sm font-black text-gold-400">
          {v.myHand.length} 张
        </span>
      </div>

      {/* 手牌区 */}
      <div className={`uno-hand-tray ${compact ? 'is-compact' : ''}`} data-uno-hand>
        {v.myHand.map((card) => {
          const playable = v.canAct && playableSet.has(card.id);
          const selected = selectedCard?.id === card.id;
          return (
            <button
              key={card.id}
              type="button"
              data-uno-card={card.id}
              disabled={!playable || busy}
              onClick={() => onClickCard(card)}
              aria-label={unoCardLabel(card)}
              className={`uno-hand-item ${playable ? 'is-playable' : v.canAct ? 'is-dim' : ''} ${selected ? 'is-selected' : ''}`}
            >
              <UnoCard card={card} width={cardWidth} />
            </button>
          );
        })}
      </div>

      {/* 底部统一触控操作栏 */}
      {selectedCard?.type === 'wild' && v.canAct ? (
        <div className="grid grid-cols-5 gap-2" role="group" aria-label="选择变色目标">
          {UNO_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              disabled={busy}
              className="btn-touch uno-pick-btn"
              style={{ background: UNO_COLOR_HEX[color].main, boxShadow: `0 4px 12px -2px ${UNO_COLOR_HEX[color].glow}` }}
              onClick={() => onChooseColor(color)}
            >
              {UNO_COLOR_NAME[color]}
            </button>
          ))}
          <button type="button" className="btn-secondary btn-touch px-2 text-xs" onClick={() => setSelectedId(null)}>
            取消
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={!v.canAct || !selectedCard || busy}
            onClick={() => {
              if (!selectedCard || selectedCard.type === 'wild') return;
              setSelectedId(null);
              void send({ type: 'play', cardId: selectedCard.id });
            }}
            className="btn-primary btn-touch col-span-2 disabled:opacity-40"
          >
            {selectedCard ? `出牌 · ${unoCardLabel(selectedCard)}` : '选择手牌出牌'}
          </button>
          <button
            type="button"
            disabled={!v.canAct || busy}
            onClick={() => void send({ type: 'draw' })}
            className={`${v.canAct && v.playableIds.length === 0 ? 'btn-primary' : 'btn-secondary'} btn-touch disabled:opacity-40`}
          >
            {v.pendingDraw > 0 ? `罚抽 +${v.pendingDraw}` : '摸牌'}
          </button>
        </div>
      )}
    </div>
  );
}

export function unoStatus(raw: unknown, nameOf: (id: string | null | undefined) => string): ReactNode {
  const v = raw as UnoView;
  if (v.phase === 'GAME_OVER' || v.canAct) return null;
  const colorLabel = UNO_COLOR_NAME[v.activeColor];
  return (
    <>
      <span className="mr-1 inline-block animate-bounce-soft">⏳</span>
      等待 {nameOf(v.currentId)} 出牌（当前{colorLabel}色）…
      <span className="ml-2 text-[10px] text-white/35">点头像可以互动</span>
    </>
  );
}
