/**
 * 对局页（布局与吹牛扑克相同）：
 *   顶部状态栏（房间号 · 音效 · 玩法 · 退出）→ 牌桌（所有人围坐）→ 状态条 → 底部操作区
 * 整屏锁定不滚动。
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { BOT_LEVEL_LABEL } from '@pt/shared';
import { useStore } from '../state/store';
import { GAME_MODULE } from '../games/registry';
import { GAME_META } from '../game';
import { audio } from '../lib/audio';
import { Avatar } from '../components/Avatar';
import { AudioToggles } from '../components/AudioToggles';
import { TableStage, type SeatInfo } from '../components/TableStage';
import { Confetti, Sheet } from '../components/ui';

const Passthrough = ({ children }: { children: ReactNode }) => <>{children}</>;

function GameOver({ onClose }: { onClose: () => void }) {
  const { view, room, me, call, nameOf, leave } = useStore();
  const { winnerId, rows } = GAME_MODULE.results(view);
  const isHost = room?.hostId === me;
  const self = room?.players.find((p) => p.id === me);
  const won = winnerId === me;
  useEffect(() => {
    audio.play(won ? 'win' : 'lose');
  }, [won]);
  const ready = room?.players.filter((p) => p.isReady || p.isHost).length ?? 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm" data-testid="game-over">
      {won && <Confetti />}
      <div className="panel w-full max-w-sm animate-pop-in bg-ink-900/95 p-5">
        <div className="text-center">
          <div className="text-5xl">{won ? '🏆' : GAME_META.emoji}</div>
          <div className="mt-1 font-card text-2xl font-bold text-gold-400 text-shadow">{won ? '你赢了！' : `${nameOf(winnerId)} 获胜`}</div>
        </div>
        <ol className="mt-4 space-y-1.5">
          {rows.map((r, i) => (
            <li key={r.id} className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 ${i === 0 ? 'border-gold-400/40 bg-gold-400/10' : 'border-white/8 bg-white/[0.03]'}`}>
              <span className="w-5 text-center text-sm font-black text-white/60">{i === 0 ? '👑' : i + 1}</span>
              <Avatar nickname={room?.players.find((x) => x.id === r.id)?.nickname ?? nameOf(r.id)} size={26} />
              <span className="truncate text-sm font-semibold">{nameOf(r.id)}</span>
              <span className="ml-auto text-right text-[11px] text-white/60">{r.detail}</span>
            </li>
          ))}
        </ol>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {isHost ? (
            <>
              <button className="btn-secondary" onClick={() => void call('game:returnToLobby')} data-testid="back-to-room">
                回到房间
              </button>
              <button className="btn-primary" onClick={() => void call('room:start')} data-testid="play-again">
                再来一局 {room && `(${ready}/${room.players.length})`}
              </button>
            </>
          ) : (
            <>
              <button className="btn-secondary" onClick={() => void leave()}>
                离开
              </button>
              <button className={self?.isReady ? 'btn-secondary' : 'btn-primary'} onClick={() => void call('room:ready', { ready: !self?.isReady })} data-testid="ready-again">
                {self?.isReady ? '等房主开局…' : '再来一局'}
              </button>
            </>
          )}
        </div>
        <button className="btn-ghost mt-2 w-full text-xs" onClick={onClose}>
          看看牌桌
        </button>
      </div>
    </div>
  );
}

export function GamePage({ onRules }: { onRules: () => void }) {
  const { room, view, connected, leave, me, nameOf } = useStore();
  const [confirmExit, setConfirmExit] = useState(false);
  const [hideOver, setHideOver] = useState(false);
  const over = (view as { phase?: string } | null)?.phase === 'GAME_OVER';
  useEffect(() => {
    if (!over) setHideOver(false);
  }, [over]);
  // 对局页锁定整屏（与吹牛扑克相同）
  useEffect(() => {
    document.documentElement.classList.add('game-locked');
    return () => document.documentElement.classList.remove('game-locked');
  }, []);

  const seats = useMemo<SeatInfo[]>(() => {
    if (!room || !view) return [];
    const info = GAME_MODULE.seatInfo(view);
    const order = ((view as { seats: { id: string; nickname: string }[] }).seats ?? []).map((s) => s.id);
    return order.map((id) => {
      const p = room.players.find((x) => x.id === id);
      const seatView = (view as { seats: { id: string; nickname: string; online?: boolean }[] }).seats.find((s) => s.id === id)!;
      return {
        id,
        nickname: p?.nickname ?? seatView.nickname,
        isHost: room.hostId === id,
        isYou: id === me,
        online: p ? p.status === 'online' : false,
        isBot: p?.isBot,
        botLabel: p?.isBot ? BOT_LEVEL_LABEL[p.botLevel ?? 'normal'] : undefined,
        isWhale: p?.isBot && p.botLevel === 'ai',
        ...info[id],
      };
    });
  }, [room, view, me]);

  if (!room || !view) return <div className="flex h-full items-center justify-center text-white/50">正在加载牌桌…</div>;
  const isHost = room.hostId === me;
  const Provider = GAME_MODULE.Provider ?? Passthrough;
  const { Center, Dock } = GAME_MODULE;
  const status = GAME_MODULE.status(view, nameOf);

  return (
    <Provider>
      <div className="game-screen felt-bg relative flex w-full flex-col" data-testid="game-page">
        <header data-testid="game-header" className="relative z-30 flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 safe-top">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="chip font-mono text-[11px]">{room.code}</span>
            <span className="chip hidden sm:inline-flex">{GAME_MODULE.configSummary(room.config, room.players.length)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <AudioToggles />
            <button type="button" data-testid="rules" className="btn-secondary h-8 w-8 px-0 py-0 text-sm" aria-label="玩法说明" title="玩法说明" onClick={onRules}>
              ?
            </button>
            <button type="button" data-testid="menu" className="btn-danger px-2.5 py-1 text-xs" onClick={() => setConfirmExit(true)}>
              退出房间
            </button>
          </div>
        </header>
        {!connected && <div className="mx-auto mb-1 rounded-full bg-amber-500/90 px-3 py-0.5 text-xs font-semibold text-ink-900">网络断开，正在重连…</div>}

        <main className="game-main relative flex-1 px-1 sm:px-3">
          <div className="absolute inset-0 mx-auto w-full max-w-[980px]">
            <TableStage mode="game" seats={seats} logo={GAME_MODULE.logo} centerY={GAME_MODULE.centerY ?? 0.5} seatExtra={GAME_MODULE.seatExtra?.(view)}>
              <Center />
            </TableStage>
          </div>
        </main>

        <div className="relative z-20 flex min-h-[34px] shrink-0 items-center justify-center gap-3 px-3">{status && <p className="text-xs text-white/60">{status}</p>}</div>

        <section className="hand-dock relative z-20 w-full shrink-0 px-2 pb-2 pt-2 safe-bottom sm:px-3">
          <div className="mx-auto w-full max-w-md">
            <Dock />
          </div>
        </section>

        {over && !hideOver && <GameOver onClose={() => setHideOver(true)} />}
        {over && hideOver && (
          <button className="btn-primary absolute bottom-[calc(16px+var(--safe-bottom))] left-1/2 z-30 -translate-x-1/2" onClick={() => setHideOver(false)}>
            查看结果
          </button>
        )}

        <Sheet open={confirmExit} onClose={() => setConfirmExit(false)} title={isHost ? '退出并解散房间？' : '退出对局？'}>
          <p className="mb-4 text-sm text-white/70">{isHost ? '你是房主。退出后房间会立即解散，所有玩家都会被请出。' : '退出后你会离开本局，其他人继续。'}</p>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-secondary" onClick={() => setConfirmExit(false)}>
              取消
            </button>
            <button className="btn-danger" onClick={() => void leave()} data-testid="leave-game">
              {isHost ? '解散并退出' : '退出'}
            </button>
          </div>
        </Sheet>
      </div>
    </Provider>
  );
}
