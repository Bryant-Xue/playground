/**
 * 对局界面。
 *
 * 布局（移动端优先）：
 *  - 顶部：房间号 / 阶段 / 音效开关 / 退出房间
 *  - 中部：椭圆牌桌，玩家按真实出牌顺序顺时针就坐（庄家在最上方）
 *  - 状态条：当前公开声明 + 质疑倒计时
 *  - 底部：操作区（揭牌 / 出牌）+ 斗地主式叠放手牌
 *
 * 重要：本组件只渲染 `GameView` 中的数据。其他玩家的真实手牌在服务端就被
 * 剔除，前端无论如何篡改都拿不到。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Card, GameView, Rank } from '@bluff-cards/shared';
import { BOT_LEVEL_LABEL, RANKS } from '@bluff-cards/shared';
import { useGame } from '../state/GameContext';
import { GameTable, type SeatPlayer } from '../components/GameTable';
import { HandPanel } from '../components/HandPanel';
import { CountdownRing, useCountdown } from '../components/Countdown';
import { AudioToggles } from '../components/AudioToggles';
import { openTutorial } from '../components/Tutorial';
import { GameOverOverlay } from './GameOverOverlay';
import { RevealOverlay } from './RevealOverlay';
import { audio } from '../lib/audio';

export function GamePage({ onExitToRoom }: { onExitToRoom: () => void }): React.ReactElement {
  const {
    game,
    room,
    playerId,
    isHost,
    playCards,
    challenge,
    passTurn,

    pending,
    pushToast,
    leaveRoom,
    dealSeq,
    subscribe,
  } = useGame();

  /* 对局中锁定整屏，防止移动端页面跟着手指滚动、回弹 */
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('game-locked');
    window.scrollTo(0, 0);
    return () => root.classList.remove('game-locked');
  }, []);

  const [selected, setSelected] = useState<string[]>([]);
  const [claimedRank, setClaimedRank] = useState<Rank | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  /** 起手时玩家是否手动选过宣称点数（手动选过就不再自动跟随选牌） */
  const manualClaimRef = useRef(false);
  const lastTurnRef = useRef<string | null>(null);

  const hand = game?.yourHand ?? [];
  const enabledRanks = useMemo(
    () => (room ? RANKS.filter((rank) => room.config.enabledRanks.includes(rank)) : [...RANKS]),
    [room],
  );

  /* --------------------- 回合切换时重置选择状态 --------------------- */
  useEffect(() => {
    if (!game) return;
    // 抢答制：质疑窗口里的下家已经可以选牌跟牌，窗口结束后轮到他时不能把选好的牌清掉，
    // 所以这里的「出牌机会」只按回合进度区分，不看 currentPlayerId
    const turnKey = `${game.roundIndex}-${game.roundPlayCount}-${game.resolution?.at ?? 0}`;
    if (game.canPlay && lastTurnRef.current !== turnKey) {
      lastTurnRef.current = turnKey;
      setSelected([]);
      // 跟牌：本回合的宣称已由起手玩家定下，直接锁定；起手则留空由玩家决定
      setClaimedRank(game.roundClaim ?? null);
      manualClaimRef.current = false;
      audio.play('yourTurn');
      const activated =
        (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation
          ?.hasBeenActive ?? false;
      if (activated && 'vibrate' in navigator) {
        try {
          navigator.vibrate?.(40);
        } catch {
          /* 忽略 */
        }
      }
    }
    if (!game.canPlay) {
      lastTurnRef.current = '';
      setSelected([]);
      setClaimedRank(null);
    }
  }, [game]);

  // 已经不在手里的牌从选择中剔除（例如被收牌 / 刷新同步）
  useEffect(() => {
    if (selected.length === 0) return;
    const ids = new Set(hand.map((card) => card.id));
    if (selected.some((id) => !ids.has(id))) setSelected((cur) => cur.filter((id) => ids.has(id)));
  }, [hand, selected]);

  /* --------------------------- 胜负音效 --------------------------- */
  useEffect(() => {
    return subscribe((message) => {
      if (message.type !== 'event') return;
      if (message.event.type === 'GAME_OVER') {
        audio.play(message.event.result.winnerId === playerId ? 'win' : 'lose', { delay: 0.3 });
      }
      if (message.event.type === 'PLAYER_LEFT') audio.play('leave');
    });
  }, [subscribe, playerId]);

  /** 本回合是否已经由起手玩家定下宣称（此时不能改口） */
  const roundClaim = game?.roundClaim ?? null;
  const isRoundStarter = Boolean(game && roundClaim && game.roundStarterId === game.youId);

  /* --------------------------- 倒计时 --------------------------- */
  const challengeRemaining = useCountdown(
    game?.challengeRemainingMs ? (game.serverNow ?? 0) + game.challengeRemainingMs : null,
    game?.serverNow,
    game?.phase === 'CHALLENGE_WINDOW',
  );
  const turnRemaining = useCountdown(
    game?.turnRemainingMs ? (game.serverNow ?? 0) + game.turnRemainingMs : null,
    game?.serverNow,
    Boolean(game?.isYourTurn && game?.canPlay),
  );

  // 最后几秒滴答提示
  const challengeSec = Math.ceil(challengeRemaining / 1000);
  const turnSec = Math.ceil(turnRemaining / 1000);
  useEffect(() => {
    if (game?.canChallenge && challengeSec > 0 && challengeSec <= 3) audio.play('tick');
  }, [challengeSec, game?.canChallenge]);
  useEffect(() => {
    if (game?.canPlay && turnSec > 0 && turnSec <= 5) audio.play('tick');
  }, [turnSec, game?.canPlay]);

  /* --------------------------- 座位 --------------------------- */
  const seats = useMemo<SeatPlayer[]>(() => {
    if (!game || !room || !playerId) return [];
    const byId = new Map(game.players.map((p) => [p.id, p]));
    const roomById = new Map(room.players.map((p) => [p.id, p]));
    const order = [...game.order];
    // 庄家（房主）永远在 0 号位（最上方）
    const hostIndex = order.indexOf(room.hostId);
    const rotated = hostIndex > 0 ? [...order.slice(hostIndex), ...order.slice(0, hostIndex)] : order;
    return rotated.map((id) => {
      if (id === playerId) {
        return {
          id,
          nickname: room.players.find((p) => p.id === id)?.nickname ?? '我',
          isHost: id === room.hostId,
          isYou: true,
          online: true,
          cardCount: game.yourHand.length,
          isCurrent: game.currentPlayerId === id,
          declined: game.declinedPlayerIds.includes(id),
          isWinner: game.result?.winnerId === id,
        };
      }
      const p = byId.get(id);
      return {
        id,
        nickname: p?.nickname ?? '玩家',
        isHost: id === room.hostId,
        isBot: Boolean(roomById.get(id)?.isBot),
        botLabel: BOT_LEVEL_LABEL[roomById.get(id)?.botLevel ?? 'normal'],
        isWhale: roomById.get(id)?.botLevel === 'ai',
        isYou: false,
        online: p?.online ?? false,
        cardCount: p?.cardCount ?? 0,
        isCurrent: Boolean(p?.isCurrentPlayer),
        declined: Boolean(p?.hasDeclinedChallenge),
        isWinner: Boolean(p?.isWinner),
      };
    });
  }, [game, room, playerId]);

  /** 选中的牌对应的「如实声明」：选中牌里最多的那个真实点数（万能牌不算） */
  const honestRank = useMemo<Rank | null>(() => {
    const counts = new Map<Rank, number>();
    for (const card of hand) {
      if (!selected.includes(card.id) || card.kind !== 'normal' || !card.rank) continue;
      counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
    }
    let best: Rank | null = null;
    for (const [rank, count] of counts) if (!best || count > counts.get(best)!) best = rank;
    return best;
  }, [hand, selected]);

  // 起手时：玩家还没手动挑点数，就自动把宣称设成选中牌的真实点数（高亮）
  useEffect(() => {
    if (!game?.canPlay || game.roundClaim || manualClaimRef.current) return;
    if (honestRank && enabledRanks.includes(honestRank)) setClaimedRank(honestRank);
  }, [honestRank, game?.canPlay, game?.roundClaim, enabledRanks]);

  if (!game || !room || !playerId) {
    return (
      <div className="flex min-h-full items-center justify-center p-6 text-white/60">
        正在同步对局…
      </div>
    );
  }

  const nameOf = (id: string | null | undefined): string =>
    !id ? '—' : id === playerId ? '你' : (game.players.find((p) => p.id === id)?.nickname ?? '玩家');
  const myNickname = room.players.find((player) => player.id === playerId)?.nickname ?? '我';

  /* --------------------------- 操作 --------------------------- */
  const toggleCard = (card: Card) => {
    if (!game.canPlay) {
      pushToast('warn', '现在还不能出牌');
      return;
    }
    setSelected((current) =>
      current.includes(card.id) ? current.filter((id) => id !== card.id) : [...current, card.id],
    );
  };

  const handlePlay = async () => {
    if (selected.length === 0) {
      pushToast('warn', '请先选择要打出的牌');
      return;
    }
    if (!claimedRank) {
      pushToast('warn', '请选择你要宣称的点数');
      return;
    }
    const ok = await playCards(selected, claimedRank);
    if (ok) {
      setSelected([]);
      setClaimedRank(null);
    }
  };

  const quickSelectHonest = () => {
    if (hand.length === 0) return;
    const claim = roundClaim ?? null;
    const card = claim
      ? (hand.find((item) => item.kind !== 'normal' || item.rank === claim) ?? hand[0]!)
      : (hand.find((item) => item.kind === 'normal') ?? hand[0]!);
    setSelected([card.id]);
    setClaimedRank(claim ?? card.rank ?? enabledRanks[0] ?? 'A');
    audio.play('select');
  };

  const selectAll = () => {
    if (hand.length === 0) return;
    setSelected(hand.map((card) => card.id));
    audio.play('select');
  };

  const selectAllOfRank = (rank: Rank, includeWilds: boolean) => {
    const ids = hand
      .filter(
        (card) =>
          (card.kind === 'normal' && card.rank === rank) || (includeWilds && card.kind !== 'normal'),
      )
      .map((card) => card.id);
    if (ids.length === 0) {
      pushToast('warn', `你手上没有 ${rank}${includeWilds ? '，也没有万能牌' : ''}`);
      return;
    }
    setSelected(ids);
    if (!roundClaim) setClaimedRank(rank);
    audio.play('select');
  };

  const selectedCards = hand.filter((card) => selected.includes(card.id));
  const shareCount =
    selectedCards.length === 0 || !claimedRank
      ? 0
      : selectedCards.filter((card) => card.kind !== 'normal' || card.rank === claimedRank).length;

  const exitText = isHost
    ? '你是庄家（房主）。退出后房间会立即解散，所有玩家都会被请出。'
    : '退出后你的手牌会移出本局，其他人继续对局。';

  return (
    <div className="game-screen felt-bg relative flex w-full flex-col">
      {/* ============================ 顶部状态栏 ============================ */}
      <header
        data-testid="game-header"
        className="relative z-30 flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 safe-top"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="chip font-mono text-[11px]">{room.code}</span>
          <span className="chip hidden sm:inline-flex">{room.config.deckCount} 副 · 张数不限</span>
          {game.discardedCount > 0 && (
            <span className="hidden text-[10px] text-white/40 md:inline">
              （{game.discardedCount} 张牌未参与本局）
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span data-testid="phase" className="sr-only">
            {game.phase}
          </span>
          <PhaseBadge phase={game.phase} />
          <AudioToggles />
          <button
            type="button"
            data-testid="open-tutorial"
            className="btn-secondary h-8 w-8 px-0 py-0 text-sm"
            aria-label="玩法说明"
            title="玩法说明"
            onClick={openTutorial}
          >
            ?
          </button>
          <button
            type="button"
            data-testid="exit-room"
            className="btn-danger px-2.5 py-1 text-xs"
            onClick={() => setConfirmExit(true)}
          >
            退出房间
          </button>
        </div>
      </header>

      {/* ============================ 牌桌 ============================ */}
      <main className="game-main relative flex-1 px-1 sm:px-3">
        <div className="absolute inset-0 mx-auto w-full max-w-[980px]">
          <GameTable mode="game" seats={seats} game={game} youId={playerId} />
        </div>
      </main>

      {/* ============================ 状态条 ============================ */}
      <div className="relative z-20 flex min-h-[42px] shrink-0 items-center justify-center gap-3 px-3">
        {game.lastClaim && game.phase === 'CHALLENGE_WINDOW' ? (
          <div className="claim-strip animate-pop-in">
            <div className="min-w-0">
              <div data-testid="last-claim" className="truncate text-sm font-bold text-gold-400">
                {nameOf(game.lastClaim.playerId)} 宣称打出了 {game.lastClaim.count} 张 {game.lastClaim.rank}
              </div>
              <div className="text-[10px] text-white/50">
                {game.isNextUp
                  ? '不信就抢先揭牌；直接跟牌就算认了这一手'
                  : game.canChallenge
                    ? `不信就抢先揭牌！${game.nextUpPlayerId ? `${nameOf(game.nextUpPlayerId)} 一跟牌就揭不了了` : '倒计时结束就揭不了了'}`
                    : game.nextUpPlayerId
                      ? `等待 ${nameOf(game.nextUpPlayerId)} 跟牌，其他人可以抢先揭牌…`
                      : '其他人可以抢先揭牌…'}
              </div>
            </div>
            <CountdownRing
              remainingMs={challengeRemaining}
              totalMs={(room.config.challengeSeconds ?? 8) * 1000}
              size={40}
            />
          </div>
        ) : game.phase === 'PLAYER_TURN' && !game.isYourTurn ? (
          <p className="text-xs text-white/60">
            <span className="mr-1 inline-block animate-bounce-soft">⏳</span>等待 {nameOf(game.currentPlayerId)} 出牌…
            <span className="ml-2 text-[10px] text-white/35">点头像可以互动</span>
          </p>
        ) : game.phase === 'REVEAL_RESULT' ? (
          <p className="text-xs text-white/60">揭牌结算中…</p>
        ) : null}
      </div>

      {/* ============================ 操作区 + 手牌 ============================ */}
      <section className="hand-dock relative z-20 w-full shrink-0 px-2 pt-2 safe-bottom sm:px-3">
        <div className="mx-auto w-full max-w-[1500px]">
          {game.canChallenge && (
            <div className="mb-2 flex gap-2 animate-slide-up">
              <button
                type="button"
                data-testid="challenge"
                className="challenge-btn btn-touch flex-1"
                onClick={() => void challenge()}
              >
                🔍 抢先揭牌
              </button>
            </div>
          )}

          {game.canPlay && (
            <div className="mb-2 space-y-1.5 animate-slide-up">
              <div className="hand-scroll -mx-1 flex gap-1.5 overflow-x-auto px-1 py-0.5">
                <button type="button" data-testid="quick-first" className="chip shrink-0 hover:bg-white/[0.12]" onClick={quickSelectHonest}>
                  如实出一张
                </button>
                <button type="button" data-testid="quick-all" className="chip shrink-0 hover:bg-white/[0.12]" onClick={selectAll}>
                  全选 {hand.length} 张
                </button>
                {enabledRanks
                  .filter((rank) => hand.some((card) => card.rank === rank))
                  .map((rank) => (
                    <button
                      key={rank}
                      type="button"
                      data-testid={`quick-rank-${rank}`}
                      className="chip shrink-0 hover:bg-white/[0.12]"
                      onClick={() => selectAllOfRank(rank, false)}
                      title={`选中所有 ${rank}`}
                    >
                      所有 {rank}
                    </button>
                  ))}
                {hand.some((card) => card.kind !== 'normal') && (
                  <button
                    type="button"
                    data-testid="quick-wilds"
                    className="chip shrink-0 border-gold-400/30 text-gold-400/90 hover:bg-gold-400/10"
                    onClick={() => setSelected(hand.filter((card) => card.kind !== 'normal').map((card) => card.id))}
                    title="选中所有大小王（万能牌）"
                  >
                    所有万能牌
                  </button>
                )}
              </div>

              {roundClaim ? (
                <div
                  data-testid="round-claim"
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-gold-400/40 bg-gold-400/10 px-3 py-1.5"
                >
                  <span className="text-[11px] text-white/60">本回合宣称</span>
                  <span className="font-card text-xl font-bold leading-none text-gold-400">{roundClaim}</span>
                  <span className="text-[11px] text-white/60">
                    {isRoundStarter
                      ? '（由你定下，本回合内不可更改）'
                      : `（由 ${nameOf(game.roundStarterId)} 定下，只能跟 ${roundClaim}）`}
                  </span>
                  <span className="chip short-hide text-[10px]">
                    第 {game.roundIndex} 回合 · 已出 {game.roundPlayCount} 手
                  </span>
                </div>
              ) : (
                <div data-testid="round-claim-picker" className="space-y-1">
                  <p className="text-[11px] text-gold-400/90">你是本回合的起手：选一个点数，本回合所有人都必须跟这个点数（可以撒谎）</p>
                  <div className="flex flex-wrap gap-1">
                    {enabledRanks.map((rank) => (
                      <button
                        key={rank}
                        type="button"
                        data-testid={`claim-${rank}`}
                        onClick={() => {
                          setClaimedRank(rank);
                          manualClaimRef.current = true;
                          audio.play('select');
                        }}
                        data-honest={honestRank === rank ? 'true' : undefined}
                        className={`claim-btn ${claimedRank === rank ? 'is-active' : ''} ${honestRank === rank ? 'is-honest' : ''}`}
                        title={honestRank === rank ? '你选中的牌就是这个点数（如实声明）' : undefined}
                      >
                        {rank}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="play-cards"
                  className="btn-primary btn-touch flex-1"
                  disabled={pending || selected.length === 0 || !claimedRank}
                  onClick={() => void handlePlay()}
                >
                  {selected.length === 0
                    ? '请先选择手牌（可左右划选）'
                    : `出 ${selected.length} 张${claimedRank ? `，宣称是 ${claimedRank}` : ''}${
                        selected.length === hand.length ? '（全部手牌）' : ''
                      }`}
                </button>
                {game.canPass && (
                  <button
                    type="button"
                    data-testid="pass-turn"
                    className="btn-secondary btn-touch shrink-0 px-4"
                    disabled={pending}
                    onClick={() => {
                      audio.play('pass');
                      void passTurn();
                    }}
                    title="不出：如果除了最后出牌的人以外都不出，牌堆会进入弃牌堆"
                  >
                    不出
                  </button>
                )}
                <span className={`w-9 text-right tabular-nums text-xs ${(game.isNextUp ? challengeSec : turnSec) <= 5 ? 'text-red-300' : 'text-white/50'}`}>
                  {game.isNextUp ? challengeSec : turnSec}s
                </span>
              </div>
              {/* 始终占位，选牌时不让下面的手牌跳动 */}
              <p className="short-hide h-4 text-center text-[11px] leading-4 text-white/45">
                {selected.length > 0 && claimedRank
                  ? shareCount === selected.length
                    ? '这次声明是真的（全部符合，或含万能牌）'
                    : '注意：其中有不符声明点数的牌，被质疑会判定为说谎'
                  : '\u00a0'}
              </p>
            </div>
          )}

          <div className="short-hide mb-1 flex items-baseline justify-between px-1">
            <span className="text-[12px] font-medium text-white/75">{myNickname}</span>
            <span className="text-[11px] text-white/40">
              {game.canPlay ? '点击或左右划动选牌，可选任意张数' : '等待其他玩家出牌…'}
            </span>
          </div>

          <HandPanel
            hand={hand}
            selectedIds={selected}
            canPlay={game.canPlay}
            dealSeq={dealSeq}
            onToggleCard={toggleCard}
            onSelectAll={selectAll}
            onClearSelection={() => setSelected([])}
            onSetSelected={setSelected}
          />
          <span className="hidden" data-testid="hand-size" data-count={hand.length} />
        </div>
      </section>

      {/* ============================ 覆盖层 ============================ */}
      <RevealOverlay />
      {game.phase === 'GAME_OVER' && game.result && (
        <GameOverOverlay result={game.result} isHost={isHost} onReturnToRoom={onExitToRoom} />
      )}
      {confirmExit && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" role="dialog">
          <div className="panel w-full max-w-sm animate-pop-in p-5 text-center">
            <h3 className="text-base font-bold text-white">退出房间？</h3>
            <p className="mt-2 text-sm text-white/65">{exitText}</p>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-secondary flex-1" onClick={() => setConfirmExit(false)}>
                继续游戏
              </button>
              <button
                type="button"
                data-testid="confirm-exit"
                className="btn-danger flex-1"
                onClick={() => {
                  setConfirmExit(false);
                  void leaveRoom();
                }}
              >
                确认退出
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PhaseBadge({ phase }: { phase: GameView['phase'] }): React.ReactElement {
  const text: Record<GameView['phase'], string> = {
    LOBBY: '等待开始',
    DEALING: '发牌中',
    PLAYER_TURN: '出牌阶段',
    CHALLENGE_WINDOW: '质疑阶段',
    REVEAL_RESULT: '公示结果',
    TURN_TRANSITION: '回合切换',
    GAME_OVER: '对局结束',
  };
  return <span className="chip hidden border-gold-400/30 text-gold-400/90 sm:inline-flex">{text[phase]}</span>;
}
