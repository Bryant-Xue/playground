/**
 * UNO 纸牌放在统一 Polaris 牌桌上：
 *  - 座位：剩余张数、剩 1 张时闪烁金色 UNO! 徽章、跳过 / 反转 / +2/+4 印章
 *  - 桌面中央：摸牌堆（轮到你可点摸牌）+ 弃牌堆（自然微旋转叠放）+ 当前花色与方向环
 *  - 底部操作区：自动整理好的手牌（可出牌高亮上浮，不可出牌略暗）、万能牌内联 4 色选择器、快捷摸牌按钮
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
  pendingWild: UnoCardData | null;
  setPendingWild(card: UnoCardData | null): void;
  busy: boolean;
  send(action: Record<string, unknown>): Promise<void>;
}

const UnoCtx = createContext<UnoCtxValue | null>(null);
const useUno = () => useContext(UnoCtx)!;

export function UnoProvider({ children }: { children: ReactNode }) {
  const { view, act } = useStore();
  const v = view as UnoView;
  const [pendingWild, setPendingWild] = useState<UnoCardData | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPendingWild(null);
  }, [v.version]);

  const send = async (action: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    buzz();
    await act(action);
    setBusy(false);
  };

  return <UnoCtx.Provider value={{ pendingWild, setPendingWild, busy, send }}>{children}</UnoCtx.Provider>;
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
      flag: v.pendingDraw > 0 ? `需应对 +${v.pendingDraw}` : '出牌中',
      timer: { remainingMs: remaining, totalMs: v.config.turnSeconds * 1000, key: `${v.version}-${v.currentId}` },
      meta: s.left ? (
        <span className="seat-tag tag-muted">离开</span>
      ) : (
        <div className="flex items-center gap-1">
          <span className="seat-tag tag-muted">{s.handCount} 张</span>
          {isUno && <span className="seat-tag uno-seat-badge">UNO!</span>}
        </div>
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
        const from = pid === me ? document.querySelector('[data-uno-hand]') : seatEl(pid);
        const to = document.querySelector('[data-uno-discard]');
        flyBetween(from, to, unoCardHtml(card, 46), { duration: 340, arc: 24 });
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
        flyBetween(from, to, unoCardHtml(null, 42), { duration: 320, arc: 20 });
        if (e.forced) fx.stamp(pid, `+${count} 张`, 'danger', 1500);
        else fx.stamp(pid, '摸牌', 'muted', 1100);
        break;
      }
      case 'UNO_CALLED':
        audio.play('knock');
        fx.stamp(e.playerId as string, 'UNO!', 'gold', 2000);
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
            <UnoCardBack width={62} />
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
          <div className="relative flex items-center justify-center" style={{ width: 68, height: 96 }}>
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
                  <UnoCard card={c} width={64} />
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
  const { view: raw } = useStore();
  const v = raw as UnoView;
  const { pendingWild, setPendingWild, busy, send } = useUno();

  if (v.phase === 'GAME_OVER') return null;

  const playableSet = new Set(v.playableIds);
  const compact = v.myHand.length > 9;
  const cardWidth = compact ? 50 : v.myHand.length > 6 ? 54 : 60;

  const onClickCard = (card: UnoCardData) => {
    if (!v.canAct || busy || !playableSet.has(card.id)) return;
    if (card.type === 'wild') {
      audio.play('select');
      setPendingWild(pendingWild?.id === card.id ? null : card);
      return;
    }
    setPendingWild(null);
    void send({ type: 'play', cardId: card.id });
  };

  const onChooseColor = (color: UnoColor) => {
    if (!pendingWild || !v.canAct || busy) return;
    const cardId = pendingWild.id;
    setPendingWild(null);
    void send({ type: 'play', cardId, chosenColor: color });
  };

  return (
    <div className="flex flex-col items-center gap-2">
      {/* 万能牌 4 色选择器 */}
      {pendingWild && v.canAct && (
        <div className="uno-color-picker" role="group" aria-label="选择变色目标">
          <span className="text-xs font-semibold text-white/80">
            {pendingWild.type === 'wild' && pendingWild.wildType === 'wild_draw4' ? '万能 +4 · 选色' : '变色牌 · 选色'}
          </span>
          <div className="flex items-center gap-2">
            {UNO_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className="uno-pick-swatch"
                style={{ background: UNO_COLOR_HEX[color].main, boxShadow: `0 4px 12px -2px ${UNO_COLOR_HEX[color].glow}` }}
                onClick={() => onChooseColor(color)}
              >
                {UNO_COLOR_NAME[color]}
              </button>
            ))}
          </div>
          <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => setPendingWild(null)}>
            取消
          </button>
        </div>
      )}

      {/* 行动提示 + 快捷摸牌按钮 */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {v.canAct && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void send({ type: 'draw' })}
            className={v.playableIds.length === 0 ? 'btn-primary py-1.5 text-xs' : 'btn-secondary py-1.5 text-xs'}
          >
            {v.pendingDraw > 0 ? `接受罚抽 (+${v.pendingDraw})` : '摸一张牌'}
          </button>
        )}
        {v.canAct && v.pendingDraw > 0 && v.playableIds.length > 0 && (
          <span className="text-xs text-amber-300/90">或出高亮牌叠加罚抽！</span>
        )}
        {v.canAct && v.pendingDraw === 0 && v.playableIds.length > 0 && (
          <span className="text-xs text-white/60">点击高亮手牌出牌</span>
        )}
      </div>

      {/* 手牌区 */}
      <div className={`uno-hand-tray ${compact ? 'is-compact' : ''}`} data-uno-hand>
        {v.myHand.map((card) => {
          const playable = v.canAct && playableSet.has(card.id);
          const selected = pendingWild?.id === card.id;
          return (
            <button
              key={card.id}
              type="button"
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
    </div>
  );
}

export function unoStatus(raw: unknown, nameOf: (id: string | null | undefined) => string): ReactNode {
  const v = raw as UnoView;
  if (v.phase === 'GAME_OVER') {
    return v.winnerId ? `${nameOf(v.winnerId)} 率先出完手牌，获胜！` : '对局结束';
  }
  const colorLabel = UNO_COLOR_NAME[v.activeColor];
  if (v.canAct) {
    if (v.pendingDraw > 0) {
      return v.playableIds.length > 0
        ? `轮到你：可出牌叠加，或摸 +${v.pendingDraw} 张`
        : `轮到你：必须罚摸 ${v.pendingDraw} 张牌`;
    }
    return v.playableIds.length > 0 ? `轮到你出牌 · 当前${colorLabel}色` : `无牌可出 · 请摸一张牌`;
  }
  return `等待 ${nameOf(v.currentId)} 出牌 · 当前${colorLabel}色`;
}
