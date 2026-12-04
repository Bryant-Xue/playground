/**
 * 揭牌结果公示层：真实牌面逐张翻开 + 「说谎！/ 属实」印章 + 收牌说明。
 * 不拦截点击，结束后牌堆会飞向收牌的玩家（见 GameTable）。
 */

import React, { useEffect, useState } from 'react';
import { useGame } from '../state/GameContext';
import { CardFace } from '../components/PlayingCard';

export function RevealOverlay(): React.ReactElement | null {
  const { game, playerId } = useGame();
  const [visible, setVisible] = useState(false);
  const resolution = game?.resolution ?? null;

  useEffect(() => {
    if (game?.phase === 'REVEAL_RESULT' && resolution) {
      setVisible(true);
      const timer = window.setTimeout(() => setVisible(false), 1900);
      return () => window.clearTimeout(timer);
    }
    setVisible(false);
    return undefined;
  }, [game?.phase, resolution]);

  if (!visible || !resolution || !game) return null;

  const nameOf = (id: string | null): string => {
    if (!id) return '有人';
    if (id === playerId) return '你';
    return game.players.find((player) => player.id === id)?.nickname ?? '玩家';
  };

  const playedName = nameOf(resolution.playerId);
  const collectorName = nameOf(resolution.collectorId);
  const cards = resolution.revealedCards;
  const width = cards.length > 10 ? 34 : cards.length > 5 ? 42 : 54;

  return (
    <div className="reveal-backdrop pointer-events-none fixed inset-0 z-40 flex items-center justify-center p-4">
      <div
        data-testid="reveal-overlay"
        className={`reveal-card relative w-full max-w-sm animate-pop-in rounded-2xl border p-5 text-center shadow-2xl ${
          resolution.lied ? 'is-lie' : 'is-truth'
        }`}
      >
        <div className="text-[11px] uppercase tracking-[0.3em] text-white/45">
          {nameOf(resolution.challengerId)} 揭牌
        </div>

        <div className="reveal-cards mt-3 flex flex-wrap justify-center gap-1">
          {cards.map((card, index) => (
            <div key={card.id} className="reveal-flip" style={{ animationDelay: `${120 + index * 80}ms` }}>
              <CardFace card={card} width={width} />
            </div>
          ))}
        </div>

        <p className="mt-3 text-sm text-white/65">
          {playedName} 宣称 {resolution.claimedCount} 张 {resolution.claimedRank}，实际是
          <span className="ml-1 font-semibold text-white">
            {cards
              .map((card) => (card.kind === 'small' ? '小王' : card.kind === 'big' ? '大王' : card.rank))
              .join('、')}
          </span>
        </p>

        <div className={`reveal-stamp ${resolution.lied ? 'is-lie' : 'is-truth'}`}>
          {resolution.lied ? '说谎！' : '属实'}
        </div>

        <div
          className={`mt-3 rounded-xl border px-4 py-2.5 text-sm font-bold ${
            resolution.lied
              ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
              : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
          }`}
        >
          {resolution.lied ? (
            <>
              {playedName} 说谎了！
              <div className="mt-0.5 text-xs font-normal text-white/70">
                {collectorName} 收走桌面 {resolution.collectedCount} 张牌
              </div>
            </>
          ) : (
            <>
              声明属实{cards.some((c) => c.kind !== 'normal') && '（含万能牌）'}
              <div className="mt-0.5 text-xs font-normal text-white/70">
                质疑失败，{collectorName} 收走桌面 {resolution.collectedCount} 张牌
              </div>
            </>
          )}
        </div>
        {resolution.collectorId && (
          <p className="mt-2 text-[11px] text-white/45">
            {collectorName} 现有 {resolution.collectorHandSize} 张手牌
          </p>
        )}
      </div>
    </div>
  );
}
