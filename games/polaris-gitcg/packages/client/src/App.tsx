import { useMemo, useState, useEffect } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  PRESET_DECKS,
  normalizeRoomCode,
  resolveBoardAssets,
  type AckResponse,
  type AiDifficulty,
  type AiPersonality,
  type DeckSpec,
  type GitcgGameEvent,
  type JoinRoomResult,
  type PlayerActionSubmission,
  type PlayerSide,
  type PlayerVisibleState,
  type PveMode,
  type RoomSnapshot,
} from '@gitcg/shared';
import { AssetPackModal } from './components/AssetPackModal';
import { BattleBoard } from './components/BattleBoard';
import { ElementBadge } from './components/CardArtwork';
import { CardEncyclopedia } from './components/CardEncyclopedia';
import { DeckBuilder } from './components/DeckBuilder';
import { PveCampaignView } from './components/PveCampaignView';
import { PvePracticeView } from './components/PvePracticeView';
import { useCatalog } from './hooks/useCatalog';
import { usePveProgress } from './hooks/usePveProgress';
import { useSavedDecks } from './hooks/useSavedDecks';

const BASE = import.meta.env.BASE_URL || '/gitcg/';
const STORAGE_NICK = 'polaris:nickname';
const STORAGE_SESSION = 'polaris:gitcg:session';

interface SavedSession {
  roomCode: string;
  playerId: string;
  sessionToken: string;
}

function readInviteCode(): string {
  const fromPath = /\/room\/([A-Za-z0-9]+)/.exec(window.location.pathname);
  if (fromPath) return normalizeRoomCode(fromPath[1]!);
  const fromQuery = new URLSearchParams(window.location.search).get('room');
  return fromQuery ? normalizeRoomCode(fromQuery) : '';
}

export function App() {
  const catalog = useCatalog();
  const decksStore = useSavedDecks();
  const pveStore = usePveProgress();

  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<'lobby' | 'campaign' | 'practice' | 'encyclopedia' | 'builder'>('lobby');
  const [pveStarting, setPveStarting] = useState(false);
  const [lastRecordedFinishKey, setLastRecordedFinishKey] = useState<string>('');
  const [assetsModalOpen, setAssetsModalOpen] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalInfo, setLegalInfo] = useState<Record<string, unknown> | null>(null);
  const [assetRefreshTick, setAssetRefreshTick] = useState(0);

  const [nickname, setNickname] = useState(() => localStorage.getItem(STORAGE_NICK) || '');
  const [joinCode, setJoinCode] = useState(() => readInviteCode());
  const [selectedDeckId, setSelectedDeckId] = useState(() => decksStore.savedDecks[0]?.id ?? `saved-${PRESET_DECKS[0]!.id}`);

  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [mySide, setMySide] = useState<PlayerSide | null>(null);
  const [myId, setMyId] = useState<string | null>(null);
  const [gameState, setGameState] = useState<PlayerVisibleState | null>(null);
  const [events, setEvents] = useState<GitcgGameEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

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
              if (res.error.code === 'ROOM_NOT_FOUND') {
                setError('先前房间已因服务重启或空闲超时关闭，请重新创建或加入房间。');
              }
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
        setEvents((prev) => [...prev, ...payload.events].slice(-200));
      }
    });
    s.on('game:error', (p: { message: string }) => setError(p.message));

    return () => {
      s.close();
    };
  }, []);

  const emitAck = <T,>(ev: string, payload?: unknown) =>
    new Promise<AckResponse<T>>((resolve) => {
      if (!socket) {
        resolve({ ok: false, error: { code: 'INTERNAL_ERROR', message: '尚未连接到服务端' } });
        return;
      }
      socket.emit(ev, payload, resolve);
    });

  const activeDeckRecord = useMemo(
    () => decksStore.savedDecks.find((d) => d.id === selectedDeckId) ?? decksStore.savedDecks[0],
    [decksStore.savedDecks, selectedDeckId],
  );

  const handleJoinOrCreate = async (mode: 'create' | 'join') => {
    setError(null);
    localStorage.setItem(STORAGE_NICK, nickname);
    const deckPayload = activeDeckRecord
      ? { deckId: activeDeckRecord.id, deckName: activeDeckRecord.name, deck: activeDeckRecord.deck }
      : { deckId: PRESET_DECKS[0]!.id };

    const res =
      mode === 'create'
        ? await emitAck<JoinRoomResult>('room:create', { nickname, ...deckPayload })
        : await emitAck<JoinRoomResult>('room:join', { roomCode: joinCode, nickname, ...deckPayload });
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

  const handleLeaveRoom = async () => {
    const returnTab = room?.mode === 'pve' ? (room.pve?.mode === 'practice' ? 'practice' : 'campaign') : 'lobby';
    await emitAck('room:leave');
    localStorage.removeItem(STORAGE_SESSION);
    setRoom(null);
    setGameState(null);
    setEvents([]);
    setActiveTab(returnTab);
    window.history.replaceState(null, '', BASE);
  };

  useEffect(() => {
    if (room?.mode === 'pve' && room.status === 'finished' && room.pve?.summary) {
      const key = `${room.code}:${room.pve.summary.rounds}:${room.pve.summary.earnedStars}:${room.pve.summary.winner}`;
      if (key !== lastRecordedFinishKey) {
        setLastRecordedFinishKey(key);
        pveStore.recordSummary(room.pve.summary);
      }
    }
  }, [room, lastRecordedFinishKey, pveStore.recordSummary]);

  const handleStartPve = async (params: {
    mode: PveMode;
    stageId?: string;
    enemyDeckId?: string;
    enemyDeck?: DeckSpec;
    enemyName?: string;
    difficulty?: AiDifficulty;
    personality?: AiPersonality;
  }) => {
    if (pveStarting) return;
    setError(null);
    setPveStarting(true);
    try {
      localStorage.setItem(STORAGE_NICK, nickname || '旅行者');
      const deckPayload = activeDeckRecord
        ? { deckId: activeDeckRecord.id, deckName: activeDeckRecord.name, deck: activeDeckRecord.deck }
        : { deckId: PRESET_DECKS[0]!.id };

      const res = await emitAck<JoinRoomResult>('pve:start', {
        nickname: nickname || '旅行者',
        ...deckPayload,
        ...params,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setLastRecordedFinishKey('');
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
    } finally {
      setPveStarting(false);
    }
  };

  const handleRestartPve = async () => {
    setError(null);
    const res = await emitAck<JoinRoomResult>('pve:restart');
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setLastRecordedFinishKey('');
    setRoom(res.data.room);
    setGameState(res.data.state);
    setEvents(res.data.events);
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

  const boardAssets = useMemo(() => resolveBoardAssets(BASE), [assetRefreshTick]);

  return (
    <div
      className="mx-auto flex min-h-screen max-w-[1400px] flex-col px-3 py-3 sm:px-5 sm:py-4"
      style={{
        backgroundImage: `radial-gradient(circle at 50% 0%, rgba(20, 80, 62, 0.25), transparent 60%), url(${boardAssets.boardBackgroundUrl})`,
        backgroundSize: 'cover',
        backgroundAttachment: 'fixed',
      }}
    >
      {/* 顶部全局导航栏 */}
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/50 px-4 py-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-3">
          <a href="/" className="text-xs font-semibold text-white/75 hover:text-[#f6dc9a]">
            ← 返回游乐场大厅
          </a>
          <span className="text-white/20">|</span>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-black text-[#f6dc9a]">七圣召唤 · Genius Invokation TCG</h1>
            <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200 ring-1 ring-emerald-400/30">
              v7.1.0 Beta
            </span>
          </div>
        </div>

        {!room && (
          <nav className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('lobby')}
              className={`rounded-xl px-3 py-1.5 font-bold transition ${
                activeTab === 'lobby' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/80 hover:bg-white/15'
              }`}
            >
              对战大厅
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('campaign')}
              className={`rounded-xl px-3 py-1.5 font-bold transition ${
                activeTab === 'campaign' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/80 hover:bg-white/15'
              }`}
            >
              冒险闯关
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('practice')}
              className={`rounded-xl px-3 py-1.5 font-bold transition ${
                activeTab === 'practice' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/80 hover:bg-white/15'
              }`}
            >
              自由练习
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('encyclopedia')}
              className={`rounded-xl px-3 py-1.5 font-bold transition ${
                activeTab === 'encyclopedia' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/80 hover:bg-white/15'
              }`}
            >
              卡牌图鉴
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('builder')}
              className={`rounded-xl px-3 py-1.5 font-bold transition ${
                activeTab === 'builder' ? 'bg-[#f6dc9a] text-[#2b1800]' : 'bg-white/5 text-white/80 hover:bg-white/15'
              }`}
            >
              牌组构筑
            </button>
          </nav>
        )}

        <div className="flex items-center gap-2.5 text-xs">
          <button
            type="button"
            onClick={() => setAssetsModalOpen(true)}
            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-white/80 hover:bg-white/15"
          >
            🎨 素材资源
          </button>
          <span className={connected ? 'text-emerald-400' : 'text-rose-400'}>
            {connected ? '● 在线' : '○ 连接中'}
          </span>
          {room && <span className="rounded-lg bg-white/10 px-2.5 py-1 font-mono font-bold text-[#f6dc9a]">房间 {room.code}</span>}
          {room && (
            <button
              type="button"
              onClick={() => void handleLeaveRoom()}
              className="rounded-lg border border-white/15 px-2.5 py-1 text-white/80 hover:bg-white/10"
            >
              退出房间
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="mb-3 flex items-center justify-between rounded-xl border border-rose-400/40 bg-rose-500/20 px-4 py-2 text-xs text-rose-100">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="ml-3 underline">关闭</button>
        </div>
      )}

      {/* 大厅视图（建房 / 图鉴 / 构筑器） */}
      {!room && activeTab === 'lobby' && (
        <main className="mx-auto my-6 grid w-full max-w-4xl gap-5 md:grid-cols-[1.15fr_1fr]">
          <section className="rounded-3xl border border-[#e2b85c]/25 bg-black/55 p-6 shadow-2xl backdrop-blur-md">
            <h2 className="mb-1 text-xl font-black text-[#f6dc9a]">开启双人对局</h2>
            <p className="mb-5 text-xs text-white/65">锁定原神七圣召唤 v7.1.0 标准规则，支持自定义构筑牌组、官方分享码与断线重连恢复。</p>

            <label className="mb-1 block text-xs font-semibold text-white/75">你的昵称</label>
            <input
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="输入昵称（1–12 字）"
              className="mb-4 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2.5 text-sm outline-none focus:border-[#f6dc9a]"
            />

            <label className="mb-1 flex items-center justify-between text-xs font-semibold text-white/75">
              <span>出战牌组（已保存 / 预设）</span>
              <button type="button" onClick={() => setActiveTab('builder')} className="text-[#f6dc9a] hover:underline">
                前往牌组构筑器 →
              </button>
            </label>
            <select
              aria-label="选择出战牌组"
              value={activeDeckRecord?.id ?? ''}
              onChange={(e) => setSelectedDeckId(e.target.value)}
              className="mb-3 w-full rounded-xl border border-white/15 bg-[#121826] px-3 py-2.5 text-sm outline-none"
            >
              {decksStore.savedDecks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.deck.characters.length}角色 / {d.deck.cards.length}张)
                </option>
              ))}
            </select>

            {activeDeckRecord && (
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs">
                <span className="text-white/55">出战阵容：</span>
                {activeDeckRecord.deck.characters.map((cid) => {
                  const ch = catalog.charMap.get(cid);
                  return (
                    <span key={cid} className="inline-flex items-center gap-1 rounded-md bg-black/35 px-2 py-0.5 font-semibold">
                      {ch && <ElementBadge code={ch.element} size={13} />}
                      <span>{catalog.getName(cid)}</span>
                    </span>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              disabled={!connected}
              onClick={() => void handleJoinOrCreate('create')}
              className="mb-4 w-full rounded-xl bg-gradient-to-b from-[#f6dc9a] to-[#c8913a] py-3 text-sm font-black text-[#2b1800] shadow-lg transition hover:brightness-110 disabled:opacity-45"
            >
              创建七圣召唤房间
            </button>

            <div className="flex gap-2">
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
                placeholder="输入 6 位房间码"
                className="flex-1 rounded-xl border border-white/15 bg-black/40 px-3 py-2.5 font-mono text-sm uppercase outline-none focus:border-[#f6dc9a]"
              />
              <button
                type="button"
                disabled={!connected || joinCode.length < 6}
                onClick={() => void handleJoinOrCreate('join')}
                className="rounded-xl border border-[#f6dc9a]/40 bg-[#f6dc9a]/15 px-5 py-2.5 text-sm font-bold text-[#f6dc9a] hover:bg-[#f6dc9a]/25 disabled:opacity-40"
              >
                加入房间
              </button>
            </div>
          </section>

          <aside className="flex flex-col justify-between rounded-3xl border border-white/10 bg-black/45 p-6 backdrop-blur-md">
            <div className="space-y-3">
              <h3 className="text-base font-bold text-[#f6dc9a]">功能亮点 · v7.1.0 Alpha</h3>
              <ul className="space-y-2 text-xs leading-relaxed text-white/75">
                <li>• 收录 147 名标准角色牌、482 张标准行动牌及 149 条关键词释义</li>
                <li>• 可视化构筑器支持天赋/共鸣/秘传校验及原版分享码导入导出</li>
                <li>• 全服务端权威结算，严格隐藏对方手牌与牌库序列</li>
                <li>• 支持多目标指引、手动/自动选骰、元素调和及断线重连恢复</li>
                <li>• 纯本地原创矢量素材与离线 Web Audio 音效，无外网依赖</li>
              </ul>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('campaign')}
                className="rounded-xl border border-[#f6dc9a]/40 bg-[#f6dc9a]/15 py-2.5 font-bold text-[#f6dc9a] hover:bg-[#f6dc9a]/25"
              >
                ⚔ PvE 冒险闯关
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('practice')}
                className="rounded-xl border border-sky-400/35 bg-sky-500/15 py-2.5 font-bold text-sky-200 hover:bg-sky-500/25"
              >
                🎯 AI 自由练习
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('encyclopedia')}
                className="rounded-xl border border-white/15 bg-white/5 py-2.5 font-bold hover:bg-white/15"
              >
                📖 浏览全量图鉴
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('builder')}
                className="rounded-xl border border-white/15 bg-white/5 py-2.5 font-bold hover:bg-white/15"
              >
                🛠 构筑我的牌组
              </button>
            </div>
          </aside>
        </main>
      )}

      {!room && activeTab === 'campaign' && (
        <PveCampaignView
          meta={pveStore.meta}
          loading={pveStore.loading}
          progress={pveStore.progress}
          isStageUnlocked={pveStore.isStageUnlocked}
          catalog={catalog}
          savedDecks={decksStore.savedDecks}
          selectedDeckId={selectedDeckId}
          onSelectDeckId={setSelectedDeckId}
          nickname={nickname}
          onNicknameChange={setNickname}
          connected={connected}
          starting={pveStarting}
          onStartStage={(stageId) => handleStartPve({ mode: 'campaign', stageId })}
          onGoBuilder={() => setActiveTab('builder')}
          onResetProgress={pveStore.resetProgress}
        />
      )}

      {!room && activeTab === 'practice' && (
        <PvePracticeView
          meta={pveStore.meta}
          loading={pveStore.loading}
          catalog={catalog}
          savedDecks={decksStore.savedDecks}
          selectedDeckId={selectedDeckId}
          onSelectDeckId={setSelectedDeckId}
          nickname={nickname}
          onNicknameChange={setNickname}
          connected={connected}
          starting={pveStarting}
          onStartPractice={(opts) => handleStartPve({ mode: 'practice', ...opts })}
          onGoBuilder={() => setActiveTab('builder')}
        />
      )}

      {!room && activeTab === 'encyclopedia' && <CardEncyclopedia catalog={catalog} />}

      {!room && activeTab === 'builder' && (
        <DeckBuilder
          catalog={catalog}
          savedDecks={decksStore.savedDecks}
          activeDeckId={selectedDeckId}
          onSelectActiveDeck={setSelectedDeckId}
          onSaveDeck={decksStore.upsertDeck}
          onCreateDeck={decksStore.createDeck}
          onDuplicateDeck={decksStore.duplicateDeck}
          onDeleteDeck={decksStore.deleteDeck}
          onValidateServer={decksStore.validateDeckServer}
          onEncodeShareCode={decksStore.encodeShareCodeServer}
          onDecodeShareCode={decksStore.decodeShareCodeServer}
          onGoPlayWithDeck={(rec) => {
            setSelectedDeckId(rec.id);
            setActiveTab('lobby');
          }}
        />
      )}

      {/* 等待室 */}
      {room && room.status === 'waiting' && (
        <main className="mx-auto my-6 w-full max-w-2xl rounded-3xl border border-[#e2b85c]/25 bg-black/55 p-6 shadow-2xl backdrop-blur-md">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-[#f6dc9a]">对局等待室 · 房间 {room.code}</h2>
              <p className="text-xs text-white/60">分享链接即可邀请好友：{window.location.href}</p>
            </div>
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(window.location.href)}
              className="rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-white/20"
            >
              复制房间链接
            </button>
          </div>

          <div className="mb-5 grid gap-3 sm:grid-cols-2">
            {room.players.map((p) => (
              <div key={p.id} className="rounded-2xl border border-white/10 bg-black/35 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white">
                    {p.nickname} {p.id === myId ? '（你）' : ''}
                  </span>
                  <span className={`text-xs font-semibold ${p.isReady ? 'text-emerald-300' : 'text-amber-200'}`}>
                    {p.isHost ? '房主' : p.isReady ? '已准备' : '未准备'}
                  </span>
                </div>
                <div className="mt-1.5 text-xs text-white/70">出战牌组：{p.deckName}</div>
                <div className="mt-1 text-[11px] text-white/45">
                  座位 P{p.side + 1} · {p.status === 'online' ? '在线' : '断线保留中'}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {room.players.find((p) => p.id === myId)?.isHost ? (
              <button
                type="button"
                disabled={room.players.length < 2 || room.players.some((p) => !p.isHost && !p.isReady)}
                onClick={async () => {
                  const res = await emitAck('room:start');
                  if (!res.ok) setError(res.error.message);
                }}
                className="rounded-xl bg-gradient-to-b from-[#f6dc9a] to-[#c8913a] px-6 py-2.5 text-sm font-black text-[#2b1800] hover:brightness-110 disabled:opacity-40"
              >
                开始对局
              </button>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  const me = room.players.find((p) => p.id === myId);
                  await emitAck('room:ready', { ready: !me?.isReady });
                }}
                className="rounded-xl bg-emerald-500 px-6 py-2.5 text-sm font-bold text-[#052e16] hover:brightness-110"
              >
                {room.players.find((p) => p.id === myId)?.isReady ? '取消准备' : '准备就绪'}
              </button>
            )}

            <select
              aria-label="房间内切换牌组"
              value={activeDeckRecord?.id ?? ''}
              onChange={async (e) => {
                setSelectedDeckId(e.target.value);
                const found = decksStore.savedDecks.find((d) => d.id === e.target.value);
                if (!found) return;
                const res = await emitAck('room:selectDeck', {
                  deckId: found.id,
                  deckName: found.name,
                  deck: found.deck,
                });
                if (!res.ok) setError(res.error.message);
              }}
              className="ml-auto rounded-xl border border-white/15 bg-[#121826] px-3 py-2 text-xs"
            >
              {decksStore.savedDecks.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
        </main>
      )}

      {/* 正式对战界面 */}
      {room && gameState && mySide !== null && (
        <BattleBoard
          room={room}
          mySide={mySide}
          gameState={gameState}
          events={events}
          catalog={catalog}
          onSubmitPrompt={submitPrompt}
          onSurrender={async () => {
            await emitAck('game:surrender');
          }}
          onLeaveRoom={handleLeaveRoom}
          onRestartPve={room.mode === 'pve' ? handleRestartPve : undefined}
        />
      )}

      <AssetPackModal
        open={assetsModalOpen}
        onClose={() => setAssetsModalOpen(false)}
        onAssetsUpdated={() => setAssetRefreshTick((t) => t + 1)}
      />

      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4 text-[11px] text-white/45">
        <span>Polaris 七圣召唤独立模块 · 规则锁定 Genshin Impact TCG v7.1.0（AGPL-3.0）</span>
        <button
          type="button"
          onClick={async () => {
            setLegalModalOpen(true);
            if (!legalInfo) {
              try {
                const res = await fetch(`${BASE}api/legal`);
                if (res.ok) setLegalInfo((await res.json()) as Record<string, unknown>);
              } catch {
                /* ignore */
              }
            }
          }}
          className="text-[#f6dc9a]/80 hover:underline"
        >
          ⚖ 开源许可证与美术版权声明 (/api/legal)
        </button>
      </footer>

      {legalModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-[#f6dc9a]/40 bg-[#0e1522] p-5 text-xs text-white/85 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-black text-[#f6dc9a]">开源许可证与美术素材版权声明</h3>
              <button
                type="button"
                onClick={() => setLegalModalOpen(false)}
                className="rounded-lg bg-white/10 px-2.5 py-1 hover:bg-white/20"
              >
                关闭
              </button>
            </div>
            <div className="space-y-2 leading-relaxed">
              <p>• 游戏规则模块（<code>polaris-gitcg</code>）基于 <code>@gi-tcg/core@0.21.0</code> 与 <code>@gi-tcg/data@0.21.0</code>，采用 <strong>AGPL-3.0</strong> 开源。</p>
              <p>• 目标规则版本固定为原神七圣召唤 <strong>v7.1.0</strong>。</p>
              <p>• 原版角色立绘与卡面美术版权归 <strong>HoYoverse / miHoYo</strong> 所有，本仓库绝不包含或公网再分发受版权保护的图片；内置 UI 全部采用原创开源矢量 SVG 与离线合成音效。</p>
              {legalInfo && (
                <pre className="max-h-48 overflow-auto rounded-xl border border-white/10 bg-black/50 p-2.5 font-mono text-[10px] text-emerald-200">
                  {JSON.stringify(legalInfo, null, 2)}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
