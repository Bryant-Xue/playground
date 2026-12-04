/**
 * 对局结束界面：获胜者、本局结果、剩余牌数、再来一局 / 返回房间。
 */

import React, { useMemo } from 'react';
import type { GameResult } from '@bluff-cards/shared';
import { useGame } from '../state/GameContext';
import { Avatar } from '../components/Avatar';

export function GameOverOverlay({
  result,
  isHost,
  onReturnToRoom,
}: {
  result: GameResult;
  isHost: boolean;
  onReturnToRoom: () => void;
}): React.ReactElement {
  const { room, playerId, returnToLobby, pushToast } = useGame();

  const isWinner = result.winnerId === playerId;
  const nameOf = (id: string, fallback: string): string =>
    room?.players.find((player) => player.id === id)?.nickname ?? fallback;

  const confetti = useMemo(
    () =>
      Array.from({ length: 26 }, (_, index) => ({
        id: index,
        left: `${(index * 37) % 100}%`,
        delay: `${(index % 9) * 0.18}s`,
        duration: `${2.2 + ((index * 7) % 12) / 10}s`,
        color: ['#e8c67a', '#7ad3e8', '#e88a7a', '#9ae87a', '#c79ae8'][index % 5]!,
        size: 6 + (index % 4) * 2,
      })),
    [],
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/75 p-4 backdrop-blur-sm">
      {/* 庆祝动画 */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        {confetti.map((piece) => (
          <span
            key={piece.id}
            className="absolute top-0 animate-confetti rounded-sm"
            style={{
              left: piece.left,
              width: piece.size,
              height: piece.size * 1.6,
              background: piece.color,
              animationDelay: piece.delay,
              animationDuration: piece.duration,
            }}
          />
        ))}
      </div>

      <div
        data-testid="game-over"
        className="relative w-full max-w-md animate-pop-in rounded-2xl border border-gold-400/25 bg-ink-800/95 p-6 shadow-2xl"
      >
        <div className="text-center">
          <div className="text-4xl">{isWinner ? '🏆' : '🎉'}</div>
          <h2
            data-testid="winner-name"
            className="mt-2 text-2xl font-bold text-gold-400 text-shadow"
          >
            {isWinner ? '你赢了！' : `${result.winnerNickname} 获胜`}
          </h2>
          <p className="mt-1 text-xs text-white/55">最先打完全部手牌的玩家获胜</p>
        </div>

        {/* 排名 */}
        <ul className="mt-5 space-y-2">
          {result.entries.map((entry) => {
            const isMe = entry.playerId === playerId;
            return (
              <li
                key={entry.playerId}
                className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${
                  entry.isWinner
                    ? 'border-gold-400/50 bg-gold-400/10'
                    : isMe
                      ? 'border-white/15 bg-white/[0.06]'
                      : 'border-white/8 bg-white/[0.03]'
                }`}
              >
                <span
                  className={`w-6 text-center text-sm font-bold ${
                    entry.rank === 1 ? 'text-gold-400' : 'text-white/45'
                  }`}
                >
                  {entry.rank === 1 ? '🥇' : entry.rank}
                </span>
                <Avatar nickname={nameOf(entry.playerId, entry.nickname)} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-white">
                    {nameOf(entry.playerId, entry.nickname)}
                    {isMe && <span className="ml-1 text-[11px] text-gold-400">（你）</span>}
                  </div>
                </div>
                <span className="chip tabular-nums">
                  {entry.remaining === 0 ? '已打完' : `剩 ${entry.remaining} 张`}
                </span>
              </li>
            );
          })}
        </ul>

        {/* 操作 */}
        <div className="mt-5 flex gap-2">
          {isHost ? (
            <>
              <button
                type="button"
                className="btn-secondary btn-touch flex-1"
                onClick={() => onReturnToRoom()}
              >
                返回房间
              </button>
              <button
                type="button"
                data-testid="play-again"
                className="btn-primary btn-touch flex-1"
                onClick={async () => {
                  await returnToLobby();
                  pushToast('info', '已回到房间，准备好后可以再来一局');
                  onReturnToRoom();
                }}
              >
                再来一局
              </button>
            </>
          ) : (
            <div className="flex-1 text-center">
              <p className="text-xs text-white/55">等待房主开启下一局…</p>
              <button
                type="button"
                className="btn-secondary btn-touch mt-3 w-full"
                onClick={() => onReturnToRoom()}
              >
                查看房间
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
