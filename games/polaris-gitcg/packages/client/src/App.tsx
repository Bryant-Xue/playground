import { useEffect, useMemo, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  PRESET_DECKS,
  normalizeRoomCode,
  resolveBoardAssets,
  resolveElementAsset,
  type AckResponse,
  type GitcgGameEvent,
  type JoinRoomResult,
  type PlayerActionSubmission,
  type PlayerSide,
  type PlayerVisibleState,
  type RoomSnapshot,
} from '@gitcg/shared';
import { CharacterCardTile, ElementBadge, HandCardTile } from './components/CardPlaceholder';

const BASE = import.meta.env.BASE_URL || '/gitcg/';
const STORAGE_NICK = 'polaris:nickname';
const STORAGE_SESSION = 'polaris:gitcg:session';

interface SavedSession {
  roomCode: string;
  playerId: string;
  sessionToken: string;
}

function readInviteCode(): string {
  const m = /\/room\/([A-Za-z0-9]+)/.exec(window.location.pathname);
  return m ? normalizeRoomCode(m[1]!) : '';
}

export function App() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [nickname, setNickname] = useState(() => localStorage.getItem(STORAGE_NICK) || '');
  const [joinCode, setJoinCode] = useState(() => readInviteCode());
  const [selectedDeckId, setSelectedDeckId] = useState(PRESET_DECKS[0]!.id);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [mySide, setMySide] = useState<PlayerSide | null>(null);
  const [myId, setMyId] = useState<string | null>(null);
  const [gameState, setGameState] = useState<PlayerVisibleState | null>(null);
  const [events, setEvents] = useState<GitcgGameEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selectedMulligan, setSelectedMulligan] = useState<number[]>([]);
  const [selectedRerollIdx, setSelectedRerollIdx] = useState<number[]>([]);

  useEffect(() => {
    const s = io({
      path: `${BASE}socket.io`,
      transports: ['websocket', 'polling'],
    });
    setSocket(s);

    s.on('connect', () => {
      setConnected(true);
      try {
        const raw = localStorage.getItem(STORAGE_SESSION);
        if (raw) {
          const saved = JSON.parse(raw) as SavedSession;
          s.emit('room:reconnect', saved, (res: AckResponse<JoinRoomResult>) => {
            if (res.ok) {
              setRoom(res.data.room);
              setMySide(res.data.side);
              setMyId(res.data.playerId);
              setGameState(res.data.state);
              setEvents(res.data.events);
            } else {
              localStorage.removeItem(STORAGE_SESSION);
            }
          });
        }
      } catch {
        localStorage.removeItem(STORAGE_SESSION);
      }
    });
    s.on('disconnect', () => setConnected(false));
    s.on('room:update', (r: RoomSnapshot) => setRoom(r));
    s.on('room:closed', (p: { reason: string }) => {
      setError(p.reason);
      setRoom(null);
      setGameState(null);
      localStorage.removeItem(STORAGE_SESSION);
    });
    s.on('game:state', (payload: { state: PlayerVisibleState; events: GitcgGameEvent[] }) => {
      setGameState(payload.state);
      if (payload.events.length > 0) {
        setEvents((prev) => [...prev, ...payload.events].slice(-120));
      }
    });
    s.on('game:error', (p: { message: string }) => setError(p.message));

    return () => {
      s.close();
    };
  }, []);

  useEffect(() => {
    setSelectedMulligan([]);
    setSelectedRerollIdx([]);
  }, [gameState?.pendingPrompt?.promptId]);

  const emitAck = <T,>(ev: string, payload?: unknown) =>
    new Promise<AckResponse<T>>((resolve) => {
      if (!socket) {
        resolve({ ok: false, error: { code: 'INTERNAL_ERROR', message: '尚未连接到服务端' } });
        return;
      }
      socket.emit(ev, payload, resolve);
    });

  const handleJoinOrCreate = async (mode: 'create' | 'join') => {
    setError(null);
    localStorage.setItem(STORAGE_NICK, nickname);
    const res =
      mode === 'create'
        ? await emitAck<JoinRoomResult>('room:create', { nickname, deckId: selectedDeckId })
        : await emitAck<JoinRoomResult>('room:join', { roomCode: joinCode, nickname, deckId: selectedDeckId });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setRoom(res.data.room);
    setMySide(res.data.side);
    setMyId(res.data.playerId);
    setGameState(res.data.state);
    setEvents(res.data.events);
    localStorage.setItem(
      STORAGE_SESSION,
      JSON.stringify({ roomCode: res.data.room.code, playerId: res.data.playerId, sessionToken: res.data.sessionToken }),
    );
    window.history.replaceState(null, '', `${BASE}room/${res.data.room.code}`);
  };

  const submitPrompt = async (submission: PlayerActionSubmission) => {
    if (!gameState?.pendingPrompt) return;
    setError(null);
    const res = await emitAck('game:action', {
      promptId: gameState.pendingPrompt.promptId,
      requestId: `${gameState.pendingPrompt.promptId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      expectedStateVersion: gameState.pendingPrompt.stateVersion,
      submission,
    });
    if (!res.ok) setError(res.error.message);
  };

  const boardAssets = useMemo(() => resolveBoardAssets(), []);
  const mePlayer = gameState && mySide !== null ? gameState.players[mySide] : null;
  const oppPlayer = gameState && mySide !== null ? gameState.players[mySide === 0 ? 1 : 0] : null;
  const prompt = gameState?.pendingPrompt ?? null;

  return (
    <div
      className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 py-4"
      style={boardAssets.boardBackgroundUrl ? { backgroundImage: `url(${boardAssets.boardBackgroundUrl})` } : undefined}
    >
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 backdrop-blur-sm">
        <div className="flex items-center gap-3">
          <a href="/" className="text-sm text-white/70 hover:text-white">
            ← 返回游乐场大厅
          </a>
          <span className="text-white/20">|</span>
          <h1 className="text-base font-bold text-[#f6dc9a]">七圣召唤 · v7.1.0（阶段三验证版）</h1>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className={connected ? 'text-emerald-400' : 'text-rose-400'}>
            {connected ? '● 已连接' : '○ 连接中'}
          </span>
          {room && <span className="rounded-lg bg-white/10 px-2.5 py-1 font-mono font-bold">房间 {room.code}</span>}
          {room && (
            <button
              type="button"
              onClick={async () => {
                await emitAck('room:leave');
                localStorage.removeItem(STORAGE_SESSION);
                setRoom(null);
                setGameState(null);
                window.history.replaceState(null, '', BASE);
              }}
              className="rounded-lg border border-white/15 px-2.5 py-1 text-white/80 hover:bg-white/10"
            >
              退出房间
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="mb-3 rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-2 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* 大厅建房/加房 */}
      {!room && (
        <main className="mx-auto my-8 w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.045] p-6 shadow-2xl">
          <h2 className="mb-4 text-xl font-bold">进入七圣召唤对局</h2>
          <label className="mb-1 block text-xs text-white/70">你的昵称</label>
          <input
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="输入昵称（1–12 字）"
            className="mb-4 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-sm outline-none focus:border-[#f6dc9a]"
          />

          <label className="mb-1 block text-xs text-white/70">选择预设牌组（v7.1.0 合法标准牌组）</label>
          <select
            value={selectedDeckId}
            onChange={(e) => setSelectedDeckId(e.target.value)}
            className="mb-4 w-full rounded-xl border border-white/15 bg-[#121622] px-3 py-2 text-sm outline-none"
          >
            {PRESET_DECKS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!connected}
            onClick={() => void handleJoinOrCreate('create')}
            className="mb-4 w-full rounded-xl bg-gradient-to-b from-[#f6dc9a] to-[#c8913a] py-2.5 text-sm font-bold text-[#2b1800] hover:brightness-110 disabled:opacity-45"
          >
            创建七圣召唤房间
          </button>

          <div className="flex gap-2">
            <input
              value={joinCode}
              onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
              placeholder="输入 6 位房间码"
              className="flex-1 rounded-xl border border-white/15 bg-black/30 px-3 py-2 font-mono text-sm uppercase outline-none focus:border-[#f6dc9a]"
            />
            <button
              type="button"
              disabled={!connected || joinCode.length < 6}
              onClick={() => void handleJoinOrCreate('join')}
              className="rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/20 disabled:opacity-40"
            >
              加入
            </button>
          </div>
        </main>
      )}

      {/* 等待室 */}
      {room && room.status === 'waiting' && (
        <main className="mx-auto my-6 w-full max-w-2xl rounded-2xl border border-white/10 bg-white/[0.045] p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold">等待双方准备（{room.players.length}/2）</h2>
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(window.location.href)}
              className="rounded-lg border border-white/15 px-3 py-1 text-xs hover:bg-white/10"
            >
              复制邀请链接
            </button>
          </div>
          <div className="mb-4 space-y-2">
            {room.players.map((p) => (
              <div key={p.id} className="flex items-center justify-between rounded-xl border border-white/10 bg-black/25 px-4 py-3">
                <div>
                  <div className="font-bold">
                    {p.nickname} {p.isHost && <span className="ml-1 text-xs text-[#f6dc9a]">[房主]</span>}
                  </div>
                  <div className="text-xs text-white/60">牌组：{p.deckName}</div>
                </div>
                <span className={`text-xs font-bold ${p.isReady ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {p.isReady ? '已准备' : '未准备'}
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={room.players.find((p) => p.id === myId)?.deckId ?? selectedDeckId}
              onChange={(e) => void emitAck('room:selectDeck', { deckId: e.target.value })}
              className="rounded-xl border border-white/15 bg-[#121622] px-3 py-2 text-sm"
            >
              {PRESET_DECKS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            {room.hostId !== myId && (
              <button
                type="button"
                onClick={() => {
                  const me = room.players.find((p) => p.id === myId);
                  void emitAck('room:ready', { ready: !me?.isReady });
                }}
                className="rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/20"
              >
                {room.players.find((p) => p.id === myId)?.isReady ? '取消准备' : '准备'}
              </button>
            )}
            {room.hostId === myId && (
              <button
                type="button"
                disabled={room.players.length < 2}
                onClick={() => void emitAck('room:start')}
                className="rounded-xl bg-gradient-to-b from-[#f6dc9a] to-[#c8913a] px-5 py-2 text-sm font-bold text-[#2b1800] disabled:opacity-45"
              >
                开始对局
              </button>
            )}
          </div>
        </main>
      )}

      {/* 正式对局调试台 */}
      {room && gameState && mePlayer && oppPlayer && (
        <main className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
          <section className="felt-board flex flex-col justify-between gap-4 rounded-2xl border border-white/15 p-4">
            {/* 顶栏状态 */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2 text-xs">
              <div className="flex items-center gap-3">
                <span className="rounded bg-white/10 px-2 py-0.5 font-bold">第 {gameState.roundNumber} 回合</span>
                <span>阶段：{gameState.phase}</span>
                <span>对方手牌：{oppPlayer.handCount} 张 | 牌库：{oppPlayer.pileCount} | 骰子：{oppPlayer.diceCount}</span>
              </div>
              {gameState.phase !== 'gameEnd' && (
                <button
                  type="button"
                  onClick={() => void emitAck('game:surrender')}
                  className="rounded border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-rose-200 hover:bg-rose-500/25"
                >
                  投降
                </button>
              )}
            </div>

            {gameState.winner !== null && (
              <div className="rounded-xl border border-[#f6dc9a] bg-amber-500/20 px-4 py-3 text-center text-base font-bold text-[#f6dc9a]">
                {gameState.winner === mySide ? '🎉 恭喜获胜！' : '本局落败，再接再厉！'}
              </div>
            )}

            {/* 对方角色与场上实体 */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-center gap-3">
                {oppPlayer.characters.map((ch) => (
                  <CharacterCardTile key={ch.id} char={ch} isActive={oppPlayer.activeCharacterId === ch.id} />
                ))}
              </div>
              {(oppPlayer.summons.length > 0 || oppPlayer.supports.length > 0) && (
                <div className="flex flex-wrap justify-center gap-2 text-xs">
                  {oppPlayer.summons.map((s) => (
                    <span key={s.id} className="rounded-lg border border-purple-400/30 bg-purple-900/30 px-2 py-1">
                      召唤物：{s.name}
                    </span>
                  ))}
                  {oppPlayer.supports.map((s) => (
                    <span key={s.id} className="rounded-lg border border-amber-400/30 bg-amber-900/30 px-2 py-1">
                      支援：{s.name}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 我方角色与召唤支援 */}
            <div className="space-y-2 border-t border-white/10 pt-3">
              {(mePlayer.summons.length > 0 || mePlayer.supports.length > 0) && (
                <div className="flex flex-wrap justify-center gap-2 text-xs">
                  {mePlayer.summons.map((s) => (
                    <span key={s.id} className="rounded-lg border border-purple-400/30 bg-purple-900/30 px-2 py-1">
                      我方召唤物：{s.name}
                    </span>
                  ))}
                  {mePlayer.supports.map((s) => (
                    <span key={s.id} className="rounded-lg border border-amber-400/30 bg-amber-900/30 px-2 py-1">
                      我方支援：{s.name}
                    </span>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-center gap-3">
                {mePlayer.characters.map((ch) => {
                  const canPickActive = prompt?.method === 'chooseActive' && prompt.candidateIds.includes(ch.id);
                  return (
                    <CharacterCardTile
                      key={ch.id}
                      char={ch}
                      isActive={mePlayer.activeCharacterId === ch.id}
                      selectable={canPickActive}
                      onSelect={() => canPickActive && void submitPrompt({ method: 'chooseActive', activeCharacterId: ch.id })}
                    />
                  );
                })}
              </div>
            </div>

            {/* 骰子 + 操作区 */}
            <div className="rounded-xl border border-white/10 bg-black/35 p-3 space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-2 text-xs text-white/60">我方骰子 ({mePlayer.diceCount})：</span>
                {(mePlayer.dice ?? []).map((d, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={prompt?.method !== 'rerollDice'}
                    onClick={() =>
                      setSelectedRerollIdx((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]))
                    }
                    className={`rounded-full transition ${selectedRerollIdx.includes(i) ? 'ring-2 ring-[#f6dc9a]' : ''}`}
                  >
                    <ElementBadge code={d} />
                  </button>
                ))}
              </div>

              {prompt?.method === 'switchHands' && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-amber-200">起始换牌（点击下方手牌选择要替换的牌）：</span>
                  <button
                    type="button"
                    onClick={() => void submitPrompt({ method: 'switchHands', removedHandIds: selectedMulligan })}
                    className="rounded-lg bg-[#f6dc9a] px-3 py-1.5 text-xs font-bold text-[#2b1800]"
                  >
                    确认换牌（已选 {selectedMulligan.length} 张）
                  </button>
                </div>
              )}

              {prompt?.method === 'chooseActive' && (
                <div className="text-xs font-semibold text-emerald-300">请点击上方高亮角色卡片作为出战角色</div>
              )}

              {prompt?.method === 'rerollDice' && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-amber-200">点击上方骰子选择重投，或直接确认：</span>
                  <button
                    type="button"
                    onClick={() =>
                      void submitPrompt({
                        method: 'rerollDice',
                        diceToReroll: selectedRerollIdx.map((idx) => prompt.dice[idx]!).filter((x) => x !== undefined),
                      })
                    }
                    className="rounded-lg bg-[#f6dc9a] px-3 py-1.5 text-xs font-bold text-[#2b1800]"
                  >
                    确认重投（{selectedRerollIdx.length} 颗）
                  </button>
                </div>
              )}

              {prompt?.method === 'selectCard' && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-amber-200">请选择一张卡牌：</span>
                  {prompt.candidateDefinitionIds.map((defId) => (
                    <button
                      key={defId}
                      type="button"
                      onClick={() => void submitPrompt({ method: 'selectCard', selectedDefinitionId: defId })}
                      className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-white/20"
                    >
                      卡牌 #{defId}
                    </button>
                  ))}
                </div>
              )}

              {prompt?.method === 'action' && (
                <div className="flex flex-wrap gap-2">
                  {prompt.actions.map((act) => (
                    <button
                      key={act.index}
                      type="button"
                      disabled={!act.valid}
                      onClick={() =>
                        void submitPrompt({
                          method: 'action',
                          chosenActionIndex: act.index,
                          usedDice: act.autoSelectedDice,
                        })
                      }
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        act.valid
                          ? act.kind === 'declareEnd'
                            ? 'border border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                            : 'bg-[#f6dc9a] text-[#2b1800] hover:brightness-110'
                          : 'cursor-not-allowed border border-white/10 bg-white/5 text-white/35'
                      }`}
                    >
                      {act.label}
                      {act.isFast && act.valid ? ' [快]' : ''}
                    </button>
                  ))}
                </div>
              )}

              {!prompt && gameState.phase !== 'gameEnd' && (
                <div className="text-xs text-white/55">等待对手操作中…（牌库剩余 {mePlayer.pileCount} 张）</div>
              )}
            </div>

            {/* 我方手牌区 */}
            <div className="flex gap-2 overflow-x-auto pb-1">
              {mePlayer.hands.map((hc, idx) =>
                hc.kind === 'visible' ? (
                  <HandCardTile
                    key={hc.id}
                    card={hc}
                    selected={selectedMulligan.includes(hc.id)}
                    onClick={() => {
                      if (prompt?.method === 'switchHands') {
                        setSelectedMulligan((prev) =>
                          prev.includes(hc.id) ? prev.filter((x) => x !== hc.id) : [...prev, hc.id],
                        );
                      }
                    }}
                  />
                ) : (
                  <div key={idx} className="h-24 w-20 rounded-xl border border-white/15 bg-black/40" />
                ),
              )}
            </div>
          </section>

          {/* 右侧对局事件日志 */}
          <aside className="flex h-[540px] flex-col rounded-2xl border border-white/10 bg-white/[0.04] p-3">
            <h3 className="mb-2 border-b border-white/10 pb-2 text-xs font-bold text-white/80">
              对局事件日志（v{gameState.stateVersion} · 仅含当前玩家合法可见信息）
            </h3>
            <div className="flex-1 space-y-1.5 overflow-y-auto text-xs text-white/75">
              {events.map((ev) => (
                <div key={ev.seq} className="rounded bg-black/25 px-2 py-1">
                  <span className="mr-1.5 font-mono text-[10px] text-white/40">#{ev.seq}</span>
                  <span>{ev.summary}</span>
                </div>
              ))}
            </div>
          </aside>
        </main>
      )}

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-white/45">
        <span>Polaris 游乐场 · 七圣召唤模块（AGPL-3.0-or-later）</span>
        <a
          href="https://github.com/Bryant-Xue/playground/tree/main/games/polaris-gitcg"
          target="_blank"
          rel="noreferrer"
          className="underline hover:text-white/80"
        >
          查看对应源代码（AGPL-3.0 Corresponding Source）
        </a>
      </footer>
    </div>
  );
}
