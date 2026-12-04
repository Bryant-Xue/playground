/**
 * 前端唯一的状态源：连接、房间快照、自己的对局视图、动作 / 聊天记录、气泡、飞行道具。
 * 服务端是唯一权威，这里只缓存服务端推送的东西。
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BOT_LEVEL_LABEL,
  describeBellEvent,
  describePigEvent,
  describeSwimEvent,
  GIFT_META,
  phrasesFor,
  tauntsFor,
  type AckResponse,
  type BotLevel,
  type ChatEvent,
  type GiftEvent,
  type JoinResult,
  type RoomSnapshot,
} from '@pt/shared';
import { GAME } from '../game';
import { audio } from '../lib/audio';
import { request, socket } from '../lib/socket';
import { storage } from '../lib/session';
import { stripBase, withBase } from '../lib/base';

export const PHRASES = phrasesFor(GAME);
/** 三维骰子从出手到停稳的时间（与 Dice3D 的动画一致） */
export const DICE_FLIGHT_MS = 1300;
/** 双骰时第二颗晚出手这么久（与 PigTable 里 throw 的 delay 一致） */
export const DICE_STAGGER_MS = 90;
export const TAUNTS = tauntsFor(GAME);

export interface LogItem {
  id: string;
  kind: 'action' | 'chat' | 'system';
  text: string;
  fromId?: string;
  at: number;
}

export type GameEvent = { type: string } & Record<string, unknown>;
type EventListener = (event: GameEvent) => void;
export type SocialMessage = { type: 'chat'; chat: ChatEvent; text: string } | { type: 'gift'; gift: GiftEvent };
type SocialListener = (message: SocialMessage) => void;

interface Store {
  connected: boolean;
  room: RoomSnapshot<Record<string, unknown>> | null;
  me: string | null;
  view: unknown | null;
  /** 贪心猪：骰子还在空中（从收到掷骰事件到落地揭晓），这期间不能再掷 */
  rolling: boolean;
  log: LogItem[];
  gifts: GiftEvent[];
  toast: string | null;
  closedReason: string | null;
  path: string;
  booting: boolean;
  nameOf(id: string | null | undefined): string;
  navigate(path: string): void;
  showToast(msg: string): void;
  onGameEvent(fn: EventListener): () => void;
  /** 聊天 / 道具：牌桌用来显示气泡和飞行动画 */
  onSocial(fn: SocialListener): () => void;
  create(nickname: string, config?: Record<string, unknown>): Promise<boolean>;
  join(code: string, nickname: string): Promise<boolean>;
  leave(): Promise<void>;
  call<T = unknown>(event: string, payload?: unknown): Promise<AckResponse<T>>;
  act(action: Record<string, unknown>): Promise<boolean>;
  addBot(level: BotLevel): Promise<void>;
  dismissClosed(): void;
}

const Ctx = createContext<Store | null>(null);

let seq = 0;
const uid = () => `${Date.now().toString(36)}-${(seq += 1)}`;

export function StoreProvider({ children }: { children: ReactNode }) {
  const [connected, setConnected] = useState(socket.connected);
  const [room, setRoom] = useState<Store['room']>(null);
  const [me, setMe] = useState<string | null>(null);
  const [view, setView] = useState<unknown | null>(null);
  const [rolling, setRolling] = useState(false);
  const [log, setLog] = useState<LogItem[]>([]);
  const [gifts, setGifts] = useState<GiftEvent[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [closedReason, setClosedReason] = useState<string | null>(null);
  const [path, setPath] = useState(() => stripBase(window.location.pathname));
  const [booting, setBooting] = useState(true);
  const listeners = useRef(new Set<EventListener>());
  const deferUntil = useRef(0);
  const pendingView = useRef<unknown | null>(null);
  const deferTimer = useRef<number>();
  const socialListeners = useRef(new Set<SocialListener>());
  const roomRef = useRef(room);
  roomRef.current = room;
  const meRef = useRef(me);
  meRef.current = me;
  const toastTimer = useRef<number>();
  // 记住离开房间的人的名字（动作记录里还会提到他们）
  const names = useRef(new Map<string, string>());

  const nameOf = useCallback((id: string | null | undefined) => {
    if (!id) return '某人';
    if (id === meRef.current) return '你';
    return roomRef.current?.players.find((p) => p.id === id)?.nickname ?? names.current.get(id) ?? '某人';
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const navigate = useCallback((p: string) => {
    const full = withBase(p);
    if (window.location.pathname !== full) window.history.pushState(null, '', full);
    setPath(p);
  }, []);

  const pushLog = useCallback((item: Omit<LogItem, 'id' | 'at'>) => {
    setLog((prev) => [...prev.slice(-120), { ...item, id: uid(), at: Date.now() }]);
  }, []);

  const applyJoin = useCallback(
    (res: JoinResult<Record<string, unknown>>) => {
      setRoom(res.room);
      setMe(res.playerId);
      setView(res.game);
      for (const p of res.room.players) names.current.set(p.id, p.nickname);
      storage.setSession({ roomCode: res.room.code, playerId: res.playerId, sessionToken: res.sessionToken });
      navigate(`/room/${res.room.code}`);
    },
    [navigate],
  );

  const resetRoom = useCallback(() => {
    setRoom(null);
    setMe(null);
    setView(null);
    setLog([]);
    storage.setSession(null);
  }, []);

  /* ----------------------------- 服务端推送 ----------------------------- */
  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      // 断线重连 / 刷新页面：用会话令牌恢复身份
      const s = storage.session();
      const m = /^\/room\/([A-Z0-9]{6})/i.exec(stripBase(window.location.pathname));
      if (s && (!m || m[1]!.toUpperCase() === s.roomCode)) {
        void request<JoinResult<Record<string, unknown>>>('room:resume', s).then((res) => {
          if (res.ok) applyJoin(res.data);
          else {
            storage.setSession(null);
            if (roomRef.current) {
              resetRoom();
              showToast(res.error.message);
            }
          }
          setBooting(false);
        });
      } else setBooting(false);
    };
    const onDisconnect = () => setConnected(false);
    const onRoom = (snap: Store['room']) => {
      const prev = roomRef.current;
      if (snap && prev) {
        for (const p of snap.players) {
          names.current.set(p.id, p.nickname);
          if (!prev.players.some((x) => x.id === p.id)) {
            pushLog({ kind: 'system', text: `${p.nickname} 加入了房间${p.isBot ? `（${BOT_LEVEL_LABEL[p.botLevel ?? 'normal']}）` : ''}` });
            audio.play('join');
          }
        }
        for (const p of prev.players) {
          if (!snap.players.some((x) => x.id === p.id)) {
            pushLog({ kind: 'system', text: `${p.nickname} 离开了房间` });
            audio.play('leave');
          }
        }
      }
      setRoom(snap);
    };
    // 贪心猪：骰子在空中时先不更新画面（分数、记录、按钮），落地那一刻再一起揭晓，避免「剧透」
    const onState = (v: unknown) => {
      const wait = deferUntil.current - Date.now();
      if (wait <= 0) {
        setView(v);
        setRolling(false);
        return;
      }
      pendingView.current = v;
      window.clearTimeout(deferTimer.current);
      deferTimer.current = window.setTimeout(() => {
        if (pendingView.current !== null) setView(pendingView.current);
        pendingView.current = null;
        setRolling(false);
      }, wait);
    };
    const onEvent = (e: GameEvent) => {
      if (e.type === 'GAME_RESET') setView(null);
      if (e.type === 'GAME_STARTED') setLog((prev) => prev.filter((x) => x.kind !== 'action'));
      if (__GAME__ === 'pig' && e.type === 'ROLLED') setRolling(true);
      if (__GAME__ === 'pig' && e.type === 'ROLLED') deferUntil.current = Date.now() + DICE_FLIGHT_MS + DICE_STAGGER_MS * (((e.dice as number[] | undefined)?.length ?? 1) - 1);
      const text =
        __GAME__ === 'swim' ? describeSwimEvent(e as never, nameOf) : __GAME__ === 'pig' ? describePigEvent(e as never, nameOf) : describeBellEvent(e as never, nameOf);
      if (text) {
        const wait = deferUntil.current - Date.now();
        if (wait > 0) window.setTimeout(() => pushLog({ kind: 'action', text }), wait);
        else pushLog({ kind: 'action', text });
      }
      for (const fn of listeners.current) fn(e);
    };
    const onChat = (c: ChatEvent) => {
      const target = c.targetId ? nameOf(c.targetId) : undefined;
      const text = c.text ?? (c.taunt !== undefined && c.taunt >= 0 ? TAUNTS[c.taunt] : PHRASES[c.phrase]) ?? '';
      if (!text) return;
      for (const fn of socialListeners.current) fn({ type: 'chat', chat: c, text });
      pushLog({ kind: 'chat', fromId: c.fromId, text: `${nameOf(c.fromId)}${target ? ` @${target}` : ''}：${text}` });
      audio.play('pop');
    };
    const onGift = (g: GiftEvent) => {
      for (const fn of socialListeners.current) fn({ type: 'gift', gift: g });
      setGifts((prev) => [...prev, g]);
      window.setTimeout(() => setGifts((prev) => prev.filter((x) => x.id !== g.id)), 2200);
      const meta = GIFT_META[g.kind];
      pushLog({ kind: 'chat', fromId: g.fromId, text: `${nameOf(g.fromId)} 朝 ${nameOf(g.targetId)} 扔了${meta.emoji}${meta.label}` });
    };
    const onClosed = (p: { reason: string }) => {
      resetRoom();
      setClosedReason(p.reason);
    };
    const onKicked = () => {
      resetRoom();
      setClosedReason('你被房主请出了房间');
    };
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('room:state', onRoom);
    socket.on('game:state', onState);
    socket.on('game:event', onEvent);
    socket.on('player:chat', onChat);
    socket.on('player:gift', onGift);
    socket.on('room:closed', onClosed);
    socket.on('room:kicked', onKicked);
    if (socket.connected) onConnect();
    // 网络慢 / 连不上时也别一直卡在「连接中」：先显示首页，连上后会自动恢复会话
    const bootTimer = window.setTimeout(() => setBooting(false), 2500);
    const onPop = () => setPath(stripBase(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('room:state', onRoom);
      socket.off('game:state', onState);
      socket.off('game:event', onEvent);
      socket.off('player:chat', onChat);
      socket.off('player:gift', onGift);
      socket.off('room:closed', onClosed);
      socket.off('room:kicked', onKicked);
      window.removeEventListener('popstate', onPop);
      window.clearTimeout(bootTimer);
    };
  }, [applyJoin, nameOf, pushLog, resetRoom, showToast]);

  /* -------------------------------- 操作 -------------------------------- */
  const call = useCallback(
    async <T,>(event: string, payload?: unknown) => {
      const res = await request<T>(event, payload);
      if (!res.ok) showToast(res.error.message);
      return res;
    },
    [showToast],
  );

  const store = useMemo<Store>(
    () => ({
      connected,
      room,
      me,
      view,
      rolling,
      log,
      gifts,
      toast,
      closedReason,
      path,
      booting,
      nameOf,
      navigate,
      showToast,
      onGameEvent(fn) {
        listeners.current.add(fn);
        return () => listeners.current.delete(fn);
      },
      onSocial(fn) {
        socialListeners.current.add(fn);
        return () => socialListeners.current.delete(fn);
      },
      async create(nickname, config) {
        storage.setNickname(nickname);
        const res = await call<JoinResult<Record<string, unknown>>>('room:create', { nickname, config });
        if (res.ok) {
          setLog([]);
          applyJoin(res.data);
        }
        return res.ok;
      },
      async join(code, nickname) {
        storage.setNickname(nickname);
        const res = await call<JoinResult<Record<string, unknown>>>('room:join', { roomCode: code, nickname });
        if (res.ok) {
          setLog([]);
          applyJoin(res.data);
        }
        return res.ok;
      },
      async leave() {
        await request('room:leave');
        resetRoom();
        navigate('/');
      },
      call,
      async act(action) {
        const v = view as { version?: number } | null;
        const res = await call('game:action', { action, requestId: `${me}-${v?.version ?? 0}-${String(action.type)}` });
        return res.ok;
      },
      async addBot(level) {
        await call('room:addBot', { level });
      },
      dismissClosed() {
        setClosedReason(null);
        navigate('/');
      },
    }),
    [applyJoin, booting, call, closedReason, connected, gifts, log, me, nameOf, navigate, path, resetRoom, rolling, room, showToast, toast, view],
  );

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
}

export function useGameEvents(fn: EventListener): void {
  const { onGameEvent } = useStore();
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onGameEvent((e) => ref.current(e)), [onGameEvent]);
}
