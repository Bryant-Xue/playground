/**
 * 应用外壳与路由。
 *
 * 路由非常轻量（只有三个视图），因此不引入 react-router，
 * 直接读取 location.pathname 即可，同时支持邀请链接
 * `https://<域名>/room/ABCDEF` 直接落地到加入房间界面。
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { isValidRoomCode, normalizeRoomCode } from '@bluff-cards/shared';
import { GameProvider, useGame } from './state/GameContext';
import { ConnectionBadge, FatalDialog, Toasts } from './components/Feedback';
import { HomePage } from './pages/HomePage';
import { RoomPage } from './pages/RoomPage';
import { GamePage } from './pages/GamePage';
import { Tutorial } from './components/Tutorial';
import { stripBase, withBase } from './lib/base';

/** 从 URL 中解析 /room/XXXXXX */
function readRoomCodeFromPath(): string | null {
  const match = /^\/room\/([^/?#]+)/i.exec(stripBase(window.location.pathname));
  if (!match?.[1]) return null;
  const code = normalizeRoomCode(decodeURIComponent(match[1]));
  return isValidRoomCode(code) ? code : null;
}

function usePathRoomCode(): string | null {
  const [code, setCode] = useState<string | null>(() => readRoomCodeFromPath());
  useEffect(() => {
    const onPop = () => setCode(readRoomCodeFromPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return code;
}

type View = 'home' | 'room' | 'game';

function Shell(): React.ReactElement {
  const { bootstrapped, room, game, resumeRoom } = useGame();
  const pathRoomCode = usePathRoomCode();
  const [view, setView] = useState<View>('home');
  const [hasEntered, setHasEntered] = useState(false);
  const [resumeChecked, setResumeChecked] = useState(false);
  const resumeAttempted = useRef(false);

  /**
   * 带 /room/XXXXXX 链接进入时，先看看本地是否保存着该房间的会话。
   *
   * 这样「刷新页面」「过一会儿再点开链接」都能回到原对局；
   * 而没有会话的新玩家会被引导到加入表单，不会绕过房间的人数与状态限制。
   */
  useEffect(() => {
    if (!bootstrapped || !pathRoomCode || resumeAttempted.current) return;
    resumeAttempted.current = true;
    void resumeRoom(pathRoomCode).finally(() => setResumeChecked(true));
  }, [bootstrapped, pathRoomCode, resumeRoom]);

  // 服务端状态决定实际视图：有对局就看牌桌，有房间就看等待界面
  useEffect(() => {
    if (room && game) {
      setView('game');
      setHasEntered(true);
      return;
    }
    if (room) {
      setView('room');
      setHasEntered(true);
      return;
    }
    setView('home');
    setHasEntered(false);
  }, [room, game]);

  const handleJoined = useCallback(() => {
    setHasEntered(true);
  }, []);

  // 进入房间后同步地址栏（不刷新页面）
  useEffect(() => {
    if (!room) return;
    const target = withBase(`room/${room.code}`);
    if (window.location.pathname !== target) {
      window.history.replaceState(null, '', target);
    }
  }, [room]);

  if (!bootstrapped || (pathRoomCode && !resumeChecked && !room)) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-3">
        <div className="animate-bounce-soft text-4xl">🃏</div>
        <p className="text-sm text-white/60">正在连接服务器…</p>
      </div>
    );
  }

  return (
    <>
      {view === 'home' && !hasEntered && (
        <HomePage initialRoomCode={pathRoomCode} onJoinedRoom={handleJoined} />
      )}
      {view === 'room' && (
        <RoomPage onGameStarted={() => setView('game')} onLeft={() => setHasEntered(false)} />
      )}
      {view === 'game' && <GamePage onExitToRoom={() => setView('room')} />}

      <Tutorial />
      <ConnectionBadge />
      <FatalDialog />
      <Toasts />
    </>
  );
}

export function App(): React.ReactElement {
  return (
    <GameProvider>
      <Shell />
    </GameProvider>
  );
}
