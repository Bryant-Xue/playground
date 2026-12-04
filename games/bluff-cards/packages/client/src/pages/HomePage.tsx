/**
 * 首页：输入昵称 → 创建房间 / 输入房间码加入。
 *
 * 目标是「尽可能简化玩家进入游戏的流程」：不需要注册，两步即可开局。
 */

import React, { useEffect, useState } from 'react';
import { isValidRoomCode, normalizeRoomCode, NICKNAME_MAX } from '@bluff-cards/shared';
import { useGame } from '../state/GameContext';
import { Avatar } from '../components/Avatar';
import { loadNickname } from '../lib/session';
import { openTutorial } from '../components/Tutorial';

export function HomePage({
  initialRoomCode,
  onJoinedRoom,
}: {
  initialRoomCode?: string | null;
  onJoinedRoom: () => void;
}): React.ReactElement {
  const { createRoom, joinRoom, nickname, setNickname, pending, pushToast } = useGame();
  const [roomCode, setRoomCode] = useState(initialRoomCode ?? '');
  const [mode, setMode] = useState<'menu' | 'join'>('menu');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!nickname) {
      const stored = loadNickname();
      if (stored) setNickname(stored);
    }
  }, [nickname, setNickname]);

  useEffect(() => {
    if (initialRoomCode) {
      setRoomCode(initialRoomCode);
      setMode('join');
    }
  }, [initialRoomCode]);

  const ensureNickname = (): boolean => {
    if (!nickname.trim()) {
      pushToast('warn', '请先输入昵称');
      return false;
    }
    return true;
  };

  const handleCreate = async () => {
    if (!ensureNickname()) return;
    setBusy(true);
    const created = await createRoom();
    setBusy(false);
    if (created) onJoinedRoom();
  };

  const handleJoin = async () => {
    if (!ensureNickname()) return;
    const code = normalizeRoomCode(roomCode);
    if (!isValidRoomCode(code)) {
      pushToast('warn', '请输入 6 位房间号（不含 0、O、1、I）');
      return;
    }
    setBusy(true);
    const joined = await joinRoom(code, nickname);
    setBusy(false);
    if (joined) onJoinedRoom();
  };

  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center gap-6 px-5 py-8 safe-top safe-bottom">
      {/* ---------------------------- 标题 ---------------------------- */}
      <header className="relative text-center">
        <a
          href="/"
          data-testid="back-to-lobby"
          className="absolute -top-2 left-0 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-white/50 transition-colors hover:bg-white/10 hover:text-white/80"
        >
          <span aria-hidden="true">‹</span> 游戏大厅
        </a>
        <div className="mb-2 flex justify-center gap-1 text-3xl" aria-hidden="true">
          <span className="-rotate-12">🂡</span>
          <span className="rotate-6">🂮</span>
        </div>
        <h1 className="font-card text-4xl font-bold tracking-wide text-gold-400 text-shadow">
          Bluff Cards
        </h1>
        <p className="mt-1 text-sm text-white/60">吹牛扑克 · 虚张声势，揭穿谎言</p>
      </header>

      {/* ---------------------------- 昵称 ---------------------------- */}
      <div className="panel p-4">
        <label className="mb-2 block text-xs font-medium text-white/60" htmlFor="nickname">
          你的昵称
        </label>
        <div className="flex items-center gap-3">
          <Avatar nickname={nickname || '?'} size={40} />
          <input
            id="nickname"
            data-testid="nickname-input"
            className="input"
            placeholder="输入昵称（1~12 个字符）"
            value={nickname}
            maxLength={NICKNAME_MAX}
            autoComplete="nickname"
            onChange={(event) => setNickname(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && mode === 'join') void handleJoin();
            }}
          />
        </div>
      </div>

      {/* ---------------------------- 操作 ---------------------------- */}
      {mode === 'menu' ? (
        <div className="space-y-3">
          <button
            type="button"
            data-testid="create-room"
            className="btn-primary btn-touch w-full text-base"
            disabled={busy || pending}
            onClick={() => void handleCreate()}
          >
            {busy ? '创建中…' : '创建房间'}
          </button>
          <button
            type="button"
            data-testid="open-join"
            className="btn-secondary btn-touch w-full text-base"
            onClick={() => setMode('join')}
          >
            加入房间
          </button>
        </div>
      ) : (
        <div className="panel animate-pop-in space-y-3 p-4">
          <label className="block text-xs font-medium text-white/60" htmlFor="roomCode">
            房间号
          </label>
          <input
            id="roomCode"
            data-testid="room-code-input"
            className="input text-center font-mono text-2xl tracking-[0.35em] uppercase"
            placeholder="ABC123"
            value={roomCode}
            maxLength={6}
            inputMode="text"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) =>
              setRoomCode(normalizeRoomCode(event.target.value).slice(0, 6))
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') void handleJoin();
            }}
          />
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setMode('menu');
                setRoomCode('');
              }}
            >
              返回
            </button>
            <button
              type="button"
              data-testid="join-room"
              className="btn-primary flex-1"
              disabled={busy || pending || roomCode.length !== 6}
              onClick={() => void handleJoin()}
            >
              {busy ? '加入中…' : '加入房间'}
            </button>
          </div>
        </div>
      )}

      {/* ---------------------------- 说明 ---------------------------- */}
      <section className="panel p-4 text-xs leading-relaxed text-white/55">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white/80">玩法速览</h2>
          <button type="button" className="chip hover:bg-white/[0.12]" onClick={openTutorial} data-testid="open-tutorial">
            📖 图文玩法说明
          </button>
        </div>
        <ol className="list-inside list-decimal space-y-1">
          <li>轮流打出手牌，并公开宣称它们是什么点数 —— 你可以说谎。</li>
          <li>其他人在限时内决定是否「揭牌」质疑你。</li>
          <li>被证实说谎的人收走桌面所有牌；质疑失败的人自己收走。</li>
          <li>最先打完手牌的人获胜。</li>
        </ol>
      </section>
    </div>
  );
}
