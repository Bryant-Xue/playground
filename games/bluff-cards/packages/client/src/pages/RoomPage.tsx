/**
 * 房间等待界面。
 *
 * 显示房间号 / 邀请链接 / 玩家名单 / 准备状态 / 房主身份 / 游戏配置，
 * 并提供「准备」「开始游戏」「复制邀请链接」「移除玩家」「关闭房间」等操作。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BOT_LEVEL_LABEL, type BotLevel, type GameConfig } from '@bluff-cards/shared';
import { useGame } from '../state/GameContext';
import { Avatar } from '../components/Avatar';
import { ConfigPanel } from '../components/ConfigPanel';
import { RoomCodeBadge, InviteLink } from '../components/InviteLink';
import { GameTable, type SeatPlayer } from '../components/GameTable';
import { AudioToggles } from '../components/AudioToggles';
import { audio } from '../lib/audio';
import { withBase } from '../lib/base';

const BOT_HINT: Record<BotLevel, string> = {
  easy: '凭感觉出牌，偶尔乱揭',
  normal: '会记牌，看破明显的谎',
  hard: '算概率、记每个人的习惯',
  ai: 'DeepSeek 大模型实时思考',
};

/** 服务器是否开放「AI 大模型」玩家（需要配置模型密钥） */
function useLlmBots(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(withBase('api/config'))
      .then((res) => res.json())
      .then((data: { features?: { llmBots?: boolean } }) => {
        if (alive) setAvailable(Boolean(data.features?.llmBots));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return available;
}

export function RoomPage({
  onGameStarted,
  onLeft,
}: {
  onGameStarted: () => void;
  onLeft: () => void;
}): React.ReactElement {
  const {
    room,
    playerId,
    isHost,
    pending,
    startGame,
    toggleReady,
    updateConfig,
    leaveRoom,
    kickPlayer,
    addBot,
    closeRoom,
    pushToast,
  } = useGame();
  const [addingBot, setAddingBot] = useState(false);
  const llmBots = useLlmBots();
  const [showConfig, setShowConfig] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  // 有人入座 / 离座时的提示音
  const countRef = useRef(room?.players.length ?? 0);
  useEffect(() => {
    const count = room?.players.length ?? 0;
    if (count > countRef.current) audio.play('join');
    else if (count < countRef.current) audio.play('leave');
    countRef.current = count;
  }, [room?.players.length]);

  const seats = useMemo<SeatPlayer[]>(
    () =>
      (room?.players ?? []).map((player) => ({
        id: player.id,
        nickname: player.nickname,
        isHost: player.isHost,
        isYou: player.id === playerId,
        online: player.status === 'online',
        cardCount: null,
        ready: player.isReady,
        isBot: Boolean(player.isBot),
        botLabel: player.botLevel ? BOT_LEVEL_LABEL[player.botLevel] : undefined,
        isWhale: player.botLevel === 'ai',
      })),
    [room?.players, playerId],
  );

  const me = room?.players.find((player) => player.id === playerId);
  const others = useMemo(
    () => (room ? room.players.filter((player) => player.id !== playerId) : []),
    [room, playerId],
  );

  if (!room) {
    return (
      <div className="flex min-h-full items-center justify-center p-6 text-white/60">
        正在加载房间…
      </div>
    );
  }

  const notReady = room.players.filter((player) => !player.isReady && !player.isHost);
  const canStart =
    isHost &&
    room.preview.valid &&
    room.players.length >= 2 &&
    notReady.length === 0 &&
    room.status !== 'playing';

  const startBlockReason = !isHost
    ? '等待房主开始游戏'
    : room.players.length < 2
      ? '至少需要 2 名玩家'
      : !room.preview.valid
        ? room.preview.errors[0]
        : notReady.length > 0
          ? `等待 ${notReady.map((player) => player.nickname).join('、')} 准备`
          : null;

  const handleStart = async () => {
    const started = await startGame();
    if (started) onGameStarted();
  };

  const handleLeave = async () => {
    await leaveRoom();
    onLeft();
  };

  return (
    <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col gap-4 px-4 py-5 safe-top safe-bottom">
      {/* ---------------------------- 顶部 ---------------------------- */}
      <header className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-white/45">房间号</div>
          <RoomCodeBadge code={room.code} data-testid="room-code" />
        </div>
        <div className="flex items-center gap-2">
          <AudioToggles />
          <span className="chip">
            {room.players.length} / 6 人
          </span>
          <span className={`chip ${room.preview.valid ? '' : 'border-red-400/40 text-red-200'}`}>
            牌库 {room.preview.deckSize} 张
          </span>
        </div>
      </header>

      {/* ---------------------------- 牌桌：按入座顺序顺时针就坐 ---------------------------- */}
      <section className="panel overflow-hidden p-2">
        <GameTable mode="lobby" seats={seats} youId={playerId ?? ''} />
        <p className="px-2 pb-1 text-center text-[11px] text-white/45">
          庄家（房主）坐在最上方，之后按入座顺序顺时针就坐，这也是出牌顺序 · 点击头像可以互动
        </p>
      </section>

      <InviteLink code={room.code} onCopied={() => pushToast('success', '邀请链接已复制')} />

      {/* ---------------------------- 玩家 ---------------------------- */}
      <section className="panel p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">玩家（{room.players.length}/6）</h2>
          {!isHost && <span className="text-[11px] text-white/45">只有房主可以开始游戏</span>}
        </div>

        <ul className="space-y-2">
          {/* 自己 */}
          {me && (
            <li className="flex items-center gap-3 rounded-xl border border-gold-400/25 bg-gold-400/[0.08] px-3 py-2">
              <Avatar nickname={me.nickname} size={38} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-white">
                  {me.nickname}
                  <span className="ml-1.5 text-[11px] font-normal text-gold-400">（你）</span>
                </div>
                <div className="text-[11px] text-white/50">
                  {me.isHost ? '房主' : me.isReady ? '已准备' : '未准备'}
                </div>
              </div>
              {me.isHost ? (
                <span className="chip border-gold-400/40 text-gold-400">房主</span>
              ) : (
                <span className={`chip ${me.isReady ? 'text-emerald-300' : 'text-white/50'}`}>
                  {me.isReady ? '✓ 已准备' : '未准备'}
                </span>
              )}
            </li>
          )}

          {/* 其他人 */}
          {others.map((player) => (
            <li
              key={player.id}
              data-testid="player-row"
              className="flex items-center gap-3 rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2"
            >
              <Avatar nickname={player.nickname} size={38} offline={player.status === 'offline'} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-white">
                  {player.nickname}
                  {player.isBot && (
                    <span className="ml-1.5 rounded-full bg-indigo-500/25 px-1.5 py-[1px] text-[10px] font-semibold text-sky-200">
                      电脑 · {BOT_LEVEL_LABEL[player.botLevel ?? 'normal']}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-white/50">
                  {player.isBot
                    ? '随时可以开局'
                    : player.status === 'offline'
                    ? '断线中…'
                    : player.isHost
                      ? '房主'
                      : player.isReady
                        ? '已准备'
                        : '未准备'}
                </div>
              </div>
              {player.isHost && <span className="chip border-gold-400/40 text-gold-400">房主</span>}
              {!player.isHost && (
                <span className={`chip ${player.isReady ? 'text-emerald-300' : 'text-white/45'}`}>
                  {player.isReady ? '✓ 已准备' : '未准备'}
                </span>
              )}
              {isHost && !player.isHost && (
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-xs text-red-300/80"
                  onClick={() => void kickPlayer(player.id)}
                >
                  移出
                </button>
              )}
            </li>
          ))}
        </ul>

        {isHost && room.status !== 'playing' && (
          <div className="mt-3 border-t border-white/8 pt-3" data-testid="add-bot-panel">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-white/80">添加电脑玩家</span>
              <span className="text-[11px] text-white/40">人不够？拉几个电脑一起玩</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {((llmBots ? ['easy', 'normal', 'hard', 'ai'] : ['easy', 'normal', 'hard']) as BotLevel[]).map((level) => (
                <button
                  key={level}
                  type="button"
                  className={`bot-level ${level === 'ai' ? 'bot-level-ai col-span-3' : ''}`}
                  data-testid={`add-bot-${level}`}
                  disabled={addingBot || room.players.length >= 6}
                  onClick={async () => {
                    setAddingBot(true);
                    await addBot(level);
                    setAddingBot(false);
                  }}
                >
                  <div className="text-sm font-semibold text-white">＋ {BOT_LEVEL_LABEL[level]}</div>
                  <div className="text-[10px] leading-tight text-white/45">{BOT_HINT[level]}</div>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ---------------------------- 配置 ---------------------------- */}
      <section className="panel p-4">
        <button
          type="button"
          className="flex w-full items-center justify-between"
          onClick={() => setShowConfig((value) => !value)}
        >
          <h2 className="text-sm font-semibold text-white">游戏配置</h2>
          <span className="text-xs text-white/50">
            {showConfig ? '收起 ▲' : isHost ? '展开修改 ▼' : '查看 ▼'}
          </span>
        </button>

        <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
          <span className="chip">{room.config.deckCount} 副牌</span>
          <span className="chip">
            {room.config.enabledRanks.length === 13
              ? '全部点数'
              : `${room.config.enabledRanks.join(' ')}`}
          </span>
          <span className="chip">
            {room.config.enableSmallJoker ? '小王 ✓' : '小王 ✗'}
          </span>
          <span className="chip">
            {room.config.enableBigJoker ? '大王 ✓' : '大王 ✗'}
          </span>
          <span className="chip">
            {room.config.dealMode === 'identical' ? '完全相同手牌' : '等量随机发牌'}
          </span>
          <span className="chip">出牌张数不限</span>
          <span className="chip">质疑 {room.config.challengeSeconds} 秒</span>
        </div>

        {showConfig && (
          <div className="mt-4 animate-fade-in border-t border-white/8 pt-4">
            {isHost ? (
              <ConfigPanel
                config={room.config}
                playerCount={room.players.length}
                disabled={pending}
                onChange={(patch: Partial<GameConfig>) => void updateConfig(patch)}
              />
            ) : (
              <p className="text-xs text-white/50">只有房主可以修改游戏配置。</p>
            )}
          </div>
        )}
      </section>

      {/* ---------------------------- 操作 ---------------------------- */}
      <footer className="room-actions sticky bottom-0 z-30 mt-auto space-y-2 rounded-2xl border border-white/10 bg-ink-900/85 p-3 shadow-[0_-8px_30px_-12px_rgba(0,0,0,0.7)] backdrop-blur">
        {startBlockReason && (
          <p className="text-center text-[11px] text-amber-200/80">{startBlockReason}</p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-secondary btn-touch"
            data-testid="leave-room"
            onClick={() => (isHost && room.players.length > 1 ? setConfirmLeave(true) : void handleLeave())}
          >
            退出房间
          </button>

          {isHost ? (
            <>
              <button
                type="button"
                className="btn-danger btn-touch px-3"
                onClick={() => setConfirmClose(true)}
              >
                关闭
              </button>
              <button
                type="button"
                data-testid="start-game"
                className="btn-primary btn-touch flex-1"
                disabled={!canStart || pending}
                onClick={() => void handleStart()}
              >
                {pending ? '正在开始…' : '开始游戏'}
              </button>
            </>
          ) : (
            <button
              type="button"
              data-testid="toggle-ready"
              className={`btn-touch flex-1 ${me?.isReady ? 'btn-secondary' : 'btn-primary'}`}
              disabled={pending || room.status === 'playing'}
              onClick={() => void toggleReady()}
            >
              {me?.isReady ? '取消准备' : '准备'}
            </button>
          )}
        </div>
      </footer>

      {confirmLeave && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="panel w-full max-w-sm animate-pop-in p-5 text-center">
            <h3 className="text-base font-bold text-white">退出并解散房间？</h3>
            <p className="mt-2 text-sm text-white/65">你是房主，退出后房间会立即解散，其他玩家都会被请出。</p>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-secondary flex-1" onClick={() => setConfirmLeave(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn-danger flex-1"
                onClick={() => {
                  setConfirmLeave(false);
                  void handleLeave();
                }}
              >
                确认退出
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmClose && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="panel w-full max-w-sm animate-pop-in p-5 text-center">
            <h3 className="text-base font-bold text-white">关闭房间？</h3>
            <p className="mt-2 text-sm text-white/65">所有玩家都会被移出房间，此操作不可撤销。</p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="btn-secondary flex-1"
                onClick={() => setConfirmClose(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn-danger flex-1"
                onClick={() => {
                  void closeRoom();
                  setConfirmClose(false);
                }}
              >
                确认关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
