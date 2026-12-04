/** 首页（布局与吹牛扑克相同）：标题 → 昵称 → 创建 / 加入 → 玩法速览 */
import { useEffect, useState } from 'react';
import { normalizeRoomCode, validateNickname } from '@pt/shared';
import { GAME, GAME_META } from '../game';
import { withBase } from '../lib/base';
import { storage } from '../lib/session';
import { useStore } from '../state/store';
import { Avatar } from '../components/Avatar';
import { AudioToggles } from '../components/AudioToggles';

const QUICK_RULES: Record<typeof GAME, string[]> = {
  swim: ['每人 3 张手牌，桌上 3 张明牌；同花色点数相加，最高 31 分。', '轮到你：换一张 / 全换 / 过 / 敲门。敲门后其他人各走最后一手。', '亮牌时分数最低的人丢一条命，命没了就下水游泳，再输出局。', '最后留在场上的人获胜。'],
  pig: ['轮到你就一直掷骰子，点数累加成本回合分。', '随时收手，把本回合分存进总分；掷出 1 就白干。', '有人存到目标分后，其他人各剩最后一回合。', '总分最高的人获胜。'],
  bell: ['大家轮流把自己的牌翻到面前。', '两堆最上面的牌一模一样，或翻出 🔔抢购，就抢着拍铃。', '🧑‍🍳老板盯着时拍铃算错；拍错给每人一张牌，拍对收走全部明牌。', '牌输光出局，最后留下（或时间到时牌最多）的人获胜。'],
  uno: ['每人开局发 7 张手牌（房主可调 5 / 7 / 9 张），轮流打出同颜色、同点数或万能牌。', '跳过、反转、+2 与 +4 可打乱节奏，开启叠加后还能把罚牌甩给下家。', '无牌可出时摸一张；只剩最后 1 张牌时自动高喊 UNO! 提醒全场。', '最先出光手牌的人获胜！'],
};

export function HomePage({ inviteCode, onRules }: { inviteCode: string | null; onRules: () => void }) {
  const { create, join, connected } = useStore();
  const [nickname, setNickname] = useState(storage.nickname());
  const [code, setCode] = useState(inviteCode ?? '');
  const [mode, setMode] = useState<'menu' | 'join'>(inviteCode ? 'join' : 'menu');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [roomInfo, setRoomInfo] = useState<{ ok: boolean; playerCount?: number; maxPlayers?: number; status?: string } | null>(null);

  useEffect(() => {
    if (!inviteCode) return;
    fetch(withBase(`api/room/${inviteCode}`))
      .then((r) => r.json())
      .then(setRoomInfo)
      .catch(() => setRoomInfo(null));
  }, [inviteCode]);

  const check = () => {
    const v = validateNickname(nickname);
    if (!v.valid) {
      setError(v.error ?? '昵称不合法');
      return null;
    }
    setError(null);
    return v.value;
  };
  const doCreate = async () => {
    const nick = check();
    if (!nick) return;
    setBusy(true);
    await create(nick);
    setBusy(false);
  };
  const doJoin = async () => {
    const nick = check();
    if (!nick) return;
    const c = normalizeRoomCode(code);
    if (c.length !== 6) {
      setError('房间号是 6 位');
      return;
    }
    setBusy(true);
    await join(c, nick);
    setBusy(false);
  };

  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center gap-6 px-5 py-8 safe-top safe-bottom">
      <header className="relative text-center">
        <a href="/" data-testid="back-to-lobby" className="absolute -top-2 left-0 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-white/50 transition-colors hover:bg-white/10 hover:text-white/80">
          <span aria-hidden="true">‹</span> 游戏大厅
        </a>
        <div className="absolute -top-2 right-0">
          <AudioToggles />
        </div>
        <div className="mb-2 text-3xl" aria-hidden="true">
          {GAME_META.emoji}
        </div>
        <h1 className="font-card text-4xl font-bold tracking-wide text-gold-400 text-shadow">{GAME_META.latin}</h1>
        <p className="mt-1 text-sm text-white/60">
          {GAME_META.name} · {GAME_META.tagline}
        </p>
      </header>

      <div className="panel p-4">
        <label className="mb-2 block text-xs font-medium text-white/60" htmlFor="nickname">
          你的昵称
        </label>
        <div className="flex items-center gap-3">
          <Avatar nickname={nickname || '?'} size={40} />
          <input
            id="nickname"
            data-testid="nickname"
            className="input"
            placeholder="输入昵称（1~12 个字符）"
            value={nickname}
            maxLength={12}
            autoComplete="nickname"
            onChange={(e) => setNickname(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (mode === 'join' ? void doJoin() : void doCreate())}
          />
        </div>
        {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
      </div>

      {mode === 'menu' ? (
        <div className="space-y-3">
          <button type="button" data-testid="create-room" className="btn-primary btn-touch w-full text-base" disabled={busy || !connected} onClick={() => void doCreate()}>
            {busy ? '创建中…' : '创建房间'}
          </button>
          <button type="button" data-testid="open-join" className="btn-secondary btn-touch w-full text-base" onClick={() => setMode('join')}>
            加入房间
          </button>
        </div>
      ) : (
        <div className="panel animate-pop-in space-y-3 p-4">
          {inviteCode && (
            <p className="text-center text-xs text-white/70">
              {roomInfo === null
                ? '正在查看房间…'
                : roomInfo.ok
                  ? `朋友邀请你加入房间 ${inviteCode}（${roomInfo.playerCount}/${roomInfo.maxPlayers} 人${roomInfo.status === 'playing' ? '，正在对局中' : ''}）`
                  : `房间 ${inviteCode} 不存在或已解散`}
            </p>
          )}
          <label className="block text-xs font-medium text-white/60" htmlFor="roomCode">
            房间号
          </label>
          <input
            id="roomCode"
            data-testid="room-code"
            className="input text-center font-mono text-2xl tracking-[0.35em] uppercase"
            placeholder="ABC123"
            value={code}
            maxLength={6}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setCode(normalizeRoomCode(e.target.value))}
            onKeyDown={(e) => e.key === 'Enter' && void doJoin()}
          />
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={() => setMode('menu')}>
              返回
            </button>
            <button type="button" data-testid="join-room" className="btn-primary flex-1" disabled={busy || !connected || code.length !== 6} onClick={() => void doJoin()}>
              {busy ? '加入中…' : '加入房间'}
            </button>
          </div>
        </div>
      )}
      {!connected && <p className="-mt-3 text-center text-xs text-amber-200/80">正在连接服务器…</p>}

      <section className="panel p-4 text-xs leading-relaxed text-white/55">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white/80">玩法速览</h2>
          <button type="button" className="chip hover:bg-white/[0.12]" onClick={onRules} data-testid="open-rules">
            📖 图文玩法说明
          </button>
        </div>
        <ol className="list-inside list-decimal space-y-1">
          {QUICK_RULES[GAME].map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>
      </section>
      <p className="text-center text-[10px] text-white/30">
        {__GAME__ === 'swim' ? '玩法源自德国民间纸牌游戏 Schwimmen（31）' : __GAME__ === 'pig' ? '玩法源自公共领域骰子游戏 Pig' : '原创玩法，基于公共领域纸牌游戏 Snap'} · 配乐为公共领域乐曲实时合成
      </p>
    </div>
  );
}
