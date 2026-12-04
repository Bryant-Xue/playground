/**
 * 全局游戏状态（React Context + useReducer）。
 *
 * 设计原则：客户端**从不自行推断游戏结果**。
 * 这里保存的一切都来自服务端广播：
 *  - room:state  -> room
 *  - game:state  -> game（已按玩家裁剪的视图）
 *  - game:event  -> events（用于播放动画与提示）
 * 任何本地操作都只是「发请求」，等待服务端确认。
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react';
import type {
  AckResponse,
  GameError,
  GameView,
  JoinResult,
  RoomSnapshot,
  RuleEvent,
  GiftKind,
  GiftEvent,
  ChatEvent,
} from '@bluff-cards/shared';
import { getSocket, request } from '../lib/socket';
import { clearSession, loadSession, saveNickname, saveSession } from '../lib/session';

/* -------------------------------------------------------------------------- */
/*                                   状态                                      */
/* -------------------------------------------------------------------------- */

export type ConnectionStatus = 'connecting' | 'online' | 'offline';

/**
 * 动画 / 音效用的消息总线。
 *
 * 为什么不用 state：同一个 tick 里可能连续到达多条事件（例如 CARDS_PLAYED + CHALLENGE_OPENED），
 * React 会把多次 setState 合并，只留下最后一条，动画就会漏播。总线保证每条都送达。
 */
export type BusMessage =
  | { type: 'event'; event: RuleEvent }
  | { type: 'gift'; gift: GiftEvent }
  | { type: 'chat'; chat: ChatEvent };
export type BusListener = (message: BusMessage) => void;

export interface AppState {
  connection: ConnectionStatus;
  /** 自己的身份 */
  playerId: string | null;
  nickname: string;
  room: RoomSnapshot | null;
  game: GameView | null;
  /** 最近一次规则事件（用于 toast / 动画） */
  lastEvent: RuleEvent | null;
  /** 每开一局 +1，用于触发发牌动画（牌桌可能在事件到达之后才挂载） */
  dealSeq: number;
  /** 提示消息队列 */
  toasts: Toast[];
  /** 是否正在执行某个请求 */
  pending: boolean;
  /** 致命错误（例如房间被关闭） */
  fatal: { title: string; message: string } | null;
  /** 是否已经尝试过自动恢复会话 */
  bootstrapped: boolean;
}

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error' | 'warn';
  message: string;
}

const initialState: AppState = {
  connection: 'connecting',
  playerId: null,
  nickname: '',
  room: null,
  game: null,
  lastEvent: null,
  dealSeq: 0,
  toasts: [],
  pending: false,
  fatal: null,
  bootstrapped: false,
};

type Action =
  | { type: 'CONNECTION'; status: ConnectionStatus }
  | { type: 'BOOTSTRAPPED'; nickname: string }
  | { type: 'NICKNAME'; nickname: string }
  | { type: 'JOINED'; result: JoinResult; nickname: string }
  | { type: 'ROOM'; room: RoomSnapshot }
  | { type: 'GAME'; game: GameView }
  | { type: 'GAME_CLEARED' }
  | { type: 'EVENT'; event: RuleEvent }
  | { type: 'PENDING'; pending: boolean }
  | { type: 'TOAST'; toast: Toast }
  | { type: 'TOAST_DISMISS'; id: number }
  | { type: 'FATAL'; title: string; message: string }
  | { type: 'LEAVE' };

let toastSeq = 0;

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'CONNECTION':
      return { ...state, connection: action.status };
    case 'BOOTSTRAPPED':
      return { ...state, bootstrapped: true, nickname: action.nickname || state.nickname };
    case 'NICKNAME':
      return { ...state, nickname: action.nickname };
    case 'JOINED':
      return {
        ...state,
        playerId: action.result.playerId,
        nickname: action.nickname,
        room: action.result.room,
        game: action.result.game,
        fatal: null,
      };
    case 'ROOM':
      return { ...state, room: action.room };
    case 'GAME':
      // 版本号更旧的消息直接丢弃，避免乱序广播导致界面回退
      if (state.game && action.game.version < state.game.version) return state;
      return { ...state, game: action.game };
    case 'GAME_CLEARED':
      return { ...state, game: null };
    case 'EVENT':
      return {
        ...state,
        lastEvent: action.event,
        dealSeq: action.event.type === 'GAME_STARTED' ? state.dealSeq + 1 : state.dealSeq,
      };
    case 'PENDING':
      return { ...state, pending: action.pending };
    case 'TOAST':
      return { ...state, toasts: [...state.toasts.slice(-4), action.toast] };
    case 'TOAST_DISMISS':
      return { ...state, toasts: state.toasts.filter((toast) => toast.id !== action.id) };
    case 'FATAL':
      return { ...state, fatal: { title: action.title, message: action.message } };
    case 'LEAVE':
      return {
        ...initialState,
        dealSeq: state.dealSeq,
        connection: state.connection,
        bootstrapped: true,
        nickname: state.nickname,
      };
    default:
      return state;
  }
}

/* -------------------------------------------------------------------------- */
/*                                   Context                                   */
/* -------------------------------------------------------------------------- */

export interface GameContextValue extends AppState {
  isHost: boolean;
  isMyTurn: boolean;
  createRoom(config?: Record<string, unknown>): Promise<boolean>;
  joinRoom(roomCode: string, nickname: string): Promise<boolean>;
  /**
   * 尝试恢复某个房间的席位。
   * 只有 sessionStorage 中保存着该房间的会话时才会成功，
   * 因此不会被用来绕过「对局进行中禁止加入」的限制。
   */
  resumeRoom(roomCode: string): Promise<boolean>;
  leaveRoom(): Promise<void>;
  sendGift(targetId: string, kind: GiftKind): Promise<void>;
  sendChat(phrase: number): Promise<void>;
  /** 对某位玩家发吐槽短句（TAUNT_PHRASES 下标） */
  sendTaunt(targetId: string, taunt: number): Promise<void>;
  /** 打字对 AI 大模型玩家说话 */
  talkTo(targetId: string, text: string): Promise<boolean>;
  /** 订阅动画 / 音效消息，返回取消订阅函数 */
  subscribe(listener: BusListener): () => void;
  toggleReady(): Promise<void>;
  updateConfig(config: Record<string, unknown>): Promise<boolean>;
  startGame(): Promise<boolean>;
  kickPlayer(playerId: string): Promise<void>;
  /** 房主添加电脑玩家 */
  addBot(level: 'easy' | 'normal' | 'hard' | 'ai'): Promise<boolean>;
  closeRoom(): Promise<void>;
  playCards(cardIds: string[], claimedRank: string): Promise<boolean>;
  challenge(): Promise<void>;
  decline(): Promise<void>;
  /** 跟牌阶段选择不出 */
  passTurn(): Promise<void>;
  returnToLobby(): Promise<void>;
  setNickname(nickname: string): void;
  pushToast(kind: Toast['kind'], message: string): void;
  dismissToast(id: number): void;
  clearFatal(): void;
}

const GameContext = createContext<GameContextValue | null>(null);

export function GameProvider({ children }: { children: ReactNode }): React.ReactElement {
  const [state, dispatch] = useReducer(reducer, initialState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const listenersRef = useRef(new Set<BusListener>());
  const emitBus = useCallback((message: BusMessage) => {
    for (const listener of listenersRef.current) {
      try {
        listener(message);
      } catch (error) {
        console.error('[bus listener]', error);
      }
    }
  }, []);
  const subscribe = useCallback((listener: BusListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const pushToast = useCallback((kind: Toast['kind'], message: string) => {
    toastSeq += 1;
    const id = toastSeq;
    dispatch({ type: 'TOAST', toast: { id, kind, message } });
    window.setTimeout(() => dispatch({ type: 'TOAST_DISMISS', id }), 4200);
  }, []);

  const showError = useCallback(
    (error: GameError) => {
      // 一些「正常竞态」不打扰玩家
      const silent: string[] = ['ALREADY_CHALLENGED', 'CHALLENGE_WINDOW_CLOSED', 'NOT_YOUR_TURN'];
      if (error.code === 'RATE_LIMITED' && error.message.includes('手速')) return;
      if (silent.includes(error.code)) return;
      pushToast('error', error.message);
    },
    [pushToast],
  );

  /* ------------------------- socket 事件订阅 ------------------------- */
  useEffect(() => {
    const socket = getSocket();

    const onConnect = () => {
      dispatch({ type: 'CONNECTION', status: 'online' });
      const current = stateRef.current;
      const stored = loadSession();
      if (current.room && stored && stored.roomCode === current.room.code) {
        void request<JoinResult>('room:resume', {
          roomCode: stored.roomCode,
          playerId: stored.playerId,
          sessionToken: stored.sessionToken,
        }).then((response) => {
          if (response.ok) dispatch({ type: 'JOINED', result: response.data, nickname: stored.nickname });
          else if (response.error.code === 'ROOM_NOT_FOUND' || response.error.code === 'INVALID_SESSION') {
            clearSession();
            dispatch({ type: 'LEAVE' });
          }
        });
      }
    };
    const onDisconnect = () => {
      dispatch({ type: 'CONNECTION', status: 'offline' });
    };
    const onRoomState = (room: RoomSnapshot) => dispatch({ type: 'ROOM', room });
    const onGameState = (game: GameView) => dispatch({ type: 'GAME', game });
    const onGameEvent = (event: RuleEvent) => {
      dispatch({ type: 'EVENT', event });
      emitBus({ type: 'event', event });
      if (event.type === 'PLAYER_LEFT') {
        pushToast('warn', `${event.nickname} 离开了对局，其手牌已移出本局`);
      }
      if (event.type === 'GAME_RESET') dispatch({ type: 'GAME_CLEARED' });
      if (event.type === 'AUTO_PLAYED') {
        const name = stateRef.current.game?.players.find((p) => p.id === event.playerId)?.nickname;
        pushToast('warn', `${name ?? '有玩家'} 超时未出牌，系统已代为出牌`);
      }
      if (event.type === 'ACTION_REJECTED') showError(event.error);
    };
    const onGift = (gift: GiftEvent) => emitBus({ type: 'gift', gift });
    const onChat = (chat: ChatEvent) => emitBus({ type: 'chat', chat });
    const onError = (error: GameError) => showError(error);
    const onKicked = () => {
      clearSession();
      dispatch({ type: 'LEAVE' });
      dispatch({ type: 'FATAL', title: '你已被移出房间', message: '房主将你移出了房间' });
    };
    const onClosed = (payload: { reason: string }) => {
      clearSession();
      dispatch({ type: 'LEAVE' });
      dispatch({ type: 'FATAL', title: '房间已关闭', message: payload.reason });
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('room:state', onRoomState);
    socket.on('game:state', onGameState);
    socket.on('game:event', onGameEvent);
    socket.on('player:gift', onGift);
    socket.on('player:chat', onChat);
    socket.on('app:error', onError);
    socket.on('room:kicked', onKicked);
    socket.on('room:closed', onClosed);
    if (socket.connected) onConnect();

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('room:state', onRoomState);
      socket.off('game:state', onGameState);
      socket.off('game:event', onGameEvent);
      socket.off('player:gift', onGift);
      socket.off('player:chat', onChat);
      socket.off('app:error', onError);
      socket.off('room:kicked', onKicked);
      socket.off('room:closed', onClosed);
    };
  }, [pushToast, showError, emitBus]);

  /* --------------------- 自动恢复会话（刷新页面） --------------------- */
  useEffect(() => {
    const stored = loadSession();
    if (!stored) {
      dispatch({ type: 'BOOTSTRAPPED', nickname: '' });
      return;
    }
    let cancelled = false;

    const resume = async () => {
      const response = await request<JoinResult>('room:resume', {
        roomCode: stored.roomCode,
        playerId: stored.playerId,
        sessionToken: stored.sessionToken,
      });
      if (cancelled) return;

      if (response.ok) {
        dispatch({ type: 'JOINED', result: response.data, nickname: stored.nickname });
      } else {
        // 席位已失效（房间关闭 / 超时被移出）：清掉本地记录，回到首页
        clearSession();
      }
      dispatch({ type: 'BOOTSTRAPPED', nickname: stored.nickname });
    };

    const socket = getSocket();
    if (socket.connected) {
      void resume();
    } else {
      socket.once('connect', () => void resume());
      // 连接失败兜底：3 秒后仍未连上就不要一直卡在加载页
      const timer = window.setTimeout(() => {
        if (!cancelled) dispatch({ type: 'BOOTSTRAPPED', nickname: stored.nickname });
      }, 3000);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    return () => {
      cancelled = true;
    };
  }, []);

  /* ------------------------------ 断线重连 ------------------------------ */
  useEffect(() => {
    const socket = getSocket();
    const onReconnect = () => {
      const current = stateRef.current;
      // 重连后重新声明席位，服务端据此把最新状态推回来
      if (current.playerId && current.room) {
        void request<JoinResult>('room:resume', {
          roomCode: current.room.code,
          playerId: current.playerId,
          sessionToken: loadSession()?.sessionToken ?? '',
        });
      }
    };
    socket.io.on('reconnect', onReconnect);
    return () => {
      socket.io.off('reconnect', onReconnect);
    };
  }, []);

  /* ------------------------------ 操作方法 ------------------------------ */

  const withPending = useCallback(
    async <T,>(
      fn: () => Promise<AckResponse<T>>,
    ): Promise<AckResponse<T>> => {
      dispatch({ type: 'PENDING', pending: true });
      try {
        return await fn();
      } finally {
        dispatch({ type: 'PENDING', pending: false });
      }
    },
    [],
  );

  const createRoom = useCallback(
    async (config?: Record<string, unknown>) => {
      const nickname = stateRef.current.nickname.trim();
      if (!nickname) {
        pushToast('warn', '请先输入昵称');
        return false;
      }
      saveNickname(nickname);
      const response = await withPending(() =>
        request<JoinResult>('room:create', { nickname, config }),
      );
      if (!response.ok) {
        showError(response.error);
        return false;
      }
      persist(response.data, nickname);
      dispatch({ type: 'JOINED', result: response.data, nickname });
      return true;
    },
    [pushToast, showError, withPending],
  );

  const joinRoom = useCallback(
    async (roomCode: string, nickname: string) => {
      const trimmed = nickname.trim();
      if (!trimmed) {
        pushToast('warn', '请先输入昵称');
        return false;
      }
      saveNickname(trimmed);
      const response = await withPending(() =>
        request<JoinResult>('room:join', { roomCode, nickname: trimmed }),
      );
      if (!response.ok) {
        showError(response.error);
        return false;
      }
      persist(response.data, trimmed);
      dispatch({ type: 'JOINED', result: response.data, nickname: trimmed });
      dispatch({ type: 'ROOM', room: response.data.room });
      return true;
    },
    [pushToast, showError, withPending],
  );

  /**
   * 恢复席位。
   *
   * 使用场景：玩家刷新页面，或隔一会儿又从聊天记录点开房间链接，
   * 而此时 React 状态已经重置。用 sessionStorage 里的会话令牌
   * 恢复原来的席位，既能把玩家送回对局，也不会被用来绕过
   * 「对局进行中禁止加入」的限制（服务端要求令牌完全匹配）。
   */
  const resumeRoom = useCallback(
    async (roomCode: string) => {
      const stored = loadSession();
      if (!stored || stored.roomCode !== roomCode) return false;
      const response = await withPending(() =>
        request<JoinResult>('room:resume', {
          roomCode,
          playerId: stored.playerId,
          sessionToken: stored.sessionToken,
        }),
      );
      if (!response.ok) return false;
      dispatch({ type: 'JOINED', result: response.data, nickname: stored.nickname });
      return true;
    },
    [withPending],
  );

  const leaveRoom = useCallback(async () => {
    const response = await request<null>('room:leave');
    if (!response.ok && response.error.code !== 'NOT_IN_ROOM') {
      showError(response.error);
      return;
    }
    clearSession();
    dispatch({ type: 'LEAVE' });
  }, [showError]);

  const sendGift = useCallback(async (targetId: string, kind: GiftKind) => {
    const response = await request<null>('player:gift', { targetId, kind });
    if (!response.ok) showError(response.error);
  }, [showError]);

  const sendChat = useCallback(async (phrase: number) => {
    const response = await request<null>('player:chat', { phrase });
    if (!response.ok) showError(response.error);
  }, [showError]);

  const sendTaunt = useCallback(async (targetId: string, taunt: number) => {
    const response = await request<null>('player:chat', { phrase: -1, taunt, targetId });
    if (!response.ok) showError(response.error);
  }, [showError]);

  const talkTo = useCallback(async (targetId: string, text: string) => {
    const response = await request<null>('player:talk', { targetId, text });
    if (!response.ok) {
      showError(response.error);
      return false;
    }
    return true;
  }, [showError]);

  const toggleReady = useCallback(async () => {
    const current = stateRef.current;
    const me = current.room?.players.find((player) => player.id === current.playerId);
    const response = await request<RoomSnapshot>('player:ready', { ready: !me?.isReady });
    if (!response.ok) showError(response.error);
  }, [showError]);

  const updateConfig = useCallback(
    async (config: Record<string, unknown>) => {
      const response = await request<RoomSnapshot>('room:config', { config });
      if (!response.ok) {
        showError(response.error);
        return false;
      }
      dispatch({ type: 'ROOM', room: response.data });
      return true;
    },
    [showError],
  );

  const startGame = useCallback(async () => {
    const response = await withPending(() => request<RoomSnapshot>('room:start'));
    if (!response.ok) {
      showError(response.error);
      return false;
    }
    return true;
  }, [showError, withPending]);

  const kickPlayer = useCallback(
    async (playerId: string) => {
      const response = await request<null>('room:kick', { playerId });
      if (!response.ok) showError(response.error);
    },
    [showError],
  );

  const addBot = useCallback(
    async (level: 'easy' | 'normal' | 'hard' | 'ai') => {
      const response = await request<unknown>('room:addBot', { level });
      if (!response.ok) {
        showError(response.error);
        return false;
      }
      return true;
    },
    [showError],
  );

  const closeRoom = useCallback(async () => {
    const response = await request<null>('room:close');
    if (!response.ok) showError(response.error);
  }, [showError]);

  const playCards = useCallback(
    async (cardIds: string[], claimedRank: string) => {
      const response = await request<GameView>('game:play', {
        cardIds,
        claimedRank,
        // 幂等键：网络重试不会造成重复出牌
        requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      });
      if (!response.ok) {
        showError(response.error);
        return false;
      }
      dispatch({ type: 'GAME', game: response.data });
      return true;
    },
    [showError],
  );

  const challenge = useCallback(async () => {
    const response = await request<GameView>('game:challenge');
    if (!response.ok) {
      showError(response.error);
      return;
    }
    dispatch({ type: 'GAME', game: response.data });
  }, [showError]);

  const decline = useCallback(async () => {
    const response = await request<GameView>('game:decline');
    if (!response.ok) {
      showError(response.error);
      return;
    }
    dispatch({ type: 'GAME', game: response.data });
  }, [showError]);

  const passTurn = useCallback(async () => {
    const response = await request<GameView>('game:pass');
    if (!response.ok) {
      showError(response.error);
      return;
    }
    dispatch({ type: 'GAME', game: response.data });
  }, [showError]);

  const returnToLobby = useCallback(async () => {
    const response = await request<RoomSnapshot>('game:returnToLobby');
    if (!response.ok) {
      showError(response.error);
      return;
    }
    dispatch({ type: 'ROOM', room: response.data });
  }, [showError]);

  const setNickname = useCallback((nickname: string) => {
    dispatch({ type: 'NICKNAME', nickname });
  }, []);

  const dismissToast = useCallback((id: number) => {
    dispatch({ type: 'TOAST_DISMISS', id });
  }, []);

  const clearFatal = useCallback(() => {
    dispatch({ type: 'LEAVE' });
  }, []);

  const value = useMemo<GameContextValue>(() => {
    const isHost = Boolean(state.room && state.playerId === state.room.hostId);
    return {
      ...state,
      isHost,
      isMyTurn: Boolean(state.game?.isYourTurn),
      createRoom,
      joinRoom,
      resumeRoom,
      leaveRoom,
      sendGift,
      sendChat,
      sendTaunt,
      talkTo,
      passTurn,
      subscribe,
      toggleReady,
      updateConfig,
      startGame,
      kickPlayer,
      addBot,
      closeRoom,
      playCards,
      challenge,
      decline,
      returnToLobby,
      setNickname,
      pushToast,
      dismissToast,
      clearFatal,
    };
  }, [
    state,
    createRoom,
    joinRoom,
    resumeRoom,
    leaveRoom,
    sendGift,
    sendChat,
    sendTaunt,
    talkTo,
    passTurn,
    subscribe,
    toggleReady,
    updateConfig,
    startGame,
    kickPlayer,
    addBot,
    closeRoom,
    playCards,
    challenge,
    decline,
    returnToLobby,
    setNickname,
    pushToast,
    dismissToast,
    clearFatal,
  ]);

  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

function persist(result: JoinResult, nickname: string): void {
  saveSession({
    playerId: result.playerId,
    sessionToken: result.sessionToken,
    roomCode: result.room.code,
    nickname,
  });
}

export function useGame(): GameContextValue {
  const context = useContext(GameContext);
  if (!context) throw new Error('useGame 必须在 GameProvider 内部使用');
  return context;
}
