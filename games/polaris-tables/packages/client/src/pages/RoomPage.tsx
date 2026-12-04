/** 等待房间（布局与吹牛扑克相同）：房间号 → 牌桌（按入座顺序就坐）→ 邀请链接 → 玩家 → 配置 → 底部操作 */
import { useEffect, useMemo, useState } from 'react';
import { BOT_LEVEL_LABEL, type BotLevel } from '@pt/shared';
import { GAME } from '../game';
import { withBase } from '../lib/base';
import { useStore } from '../state/store';
import { GAME_MODULE } from '../games/registry';
import { Avatar } from '../components/Avatar';
import { AudioToggles } from '../components/AudioToggles';
import { InviteLink, RoomCodeBadge } from '../components/InviteLink';
import { TableStage, type SeatInfo } from '../components/TableStage';
import { Sheet } from '../components/ui';

const BOT_HINT: Record<BotLevel, string> =
  __GAME__ === 'swim'
    ? { easy: '常看漏好牌、乱敲门', normal: '贪心换牌，分够就敲', hard: '前瞻模拟，记得谁拿了什么', ai: 'DeepSeek 大模型挑选计算结果，还会聊天' }
    : __GAME__ === 'pig'
      ? { easy: '凭感觉，时贪时怂', normal: '经典打法：攒够 20 就收', hard: '看局势调整，终局精算', ai: 'DeepSeek 大模型挑选计算结果，还会聊天' }
      : { easy: '反应慢，常看漏、会手滑', normal: '一般人的手速', hard: '手快眼尖，很少出错', ai: '高手的手速，DeepSeek 负责聊天吐槽' };

export function RoomPage({ onRules }: { onRules: () => void }) {
  const { room, me, call, addBot, leave, showToast } = useStore();
  const [llm, setLlm] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    fetch(withBase('api/config'))
      .then((r) => r.json())
      .then((c) => setLlm(Boolean(c?.features?.llmBots)))
      .catch(() => setLlm(false));
  }, []);
  const seats = useMemo<SeatInfo[]>(
    () =>
      (room?.players ?? []).map((p) => ({
        id: p.id,
        nickname: p.nickname,
        isHost: p.isHost,
        isYou: p.id === me,
        online: p.status === 'online',
        isBot: p.isBot,
        botLabel: p.isBot ? BOT_LEVEL_LABEL[p.botLevel ?? 'normal'] : undefined,
        isWhale: p.isBot && p.botLevel === 'ai',
        ready: p.isReady || p.isBot,
      })),
    [room, me],
  );
  if (!room || !me) return null;
  const isHost = room.hostId === me;
  const self = room.players.find((p) => p.id === me);
  const others = room.players.filter((p) => p.id !== me);
  const full = room.players.length >= room.maxPlayers;
  const notReady = room.players.filter((p) => !p.isReady && !p.isHost && !p.isBot);
  const block = !isHost
    ? '等待房主开始游戏'
    : room.players.length < room.minPlayers
      ? `至少需要 ${room.minPlayers} 名玩家（可以加电脑）`
      : notReady.length
        ? `等待 ${notReady.map((p) => p.nickname).join('、')} 准备`
        : null;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col gap-4 px-4 py-5 safe-top safe-bottom">
      <header className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-white/45">房间号</div>
          <RoomCodeBadge code={room.code} data-testid="room-code-display" />
        </div>
        <div className="flex items-center gap-2">
          <AudioToggles />
          <button type="button" className="btn-secondary h-8 w-8 px-0 py-0 text-sm" onClick={onRules} aria-label="玩法说明">
            ?
          </button>
          <span className="chip">
            {room.players.length} / {room.maxPlayers} 人
          </span>
        </div>
      </header>

      <section className="panel overflow-hidden p-2">
        <TableStage
          mode="lobby"
          seats={seats}
          logo={GAME_MODULE.logo}
          lobbyText={
            <>
              <div className="text-[11px] tracking-[0.3em] text-white/45">等待开局</div>
              <div className="mt-1 text-xs text-white/60">
                {room.players.length} / {room.maxPlayers} 人已入座
              </div>
              <div className="mt-0.5 text-[10px] text-white/35">{GAME_MODULE.lobbyHint}</div>
            </>
          }
        />
        <p className="px-2 pb-1 text-center text-[11px] text-white/45">房主坐在最上方，之后按入座顺序顺时针就坐 · 点击头像可以互动</p>
      </section>

      <InviteLink code={room.code} onCopied={() => showToast('邀请链接已复制')} />

      <section className="panel p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">
            玩家（{room.players.length}/{room.maxPlayers}）
          </h2>
          {!isHost && <span className="text-[11px] text-white/45">只有房主可以开始游戏</span>}
        </div>
        <ul className="space-y-2" data-testid="players">
          {self && (
            <li className="flex items-center gap-3 rounded-xl border border-gold-400/25 bg-gold-400/[0.08] px-3 py-2">
              <Avatar nickname={self.nickname} size={38} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-white">
                  {self.nickname}
                  <span className="ml-1.5 text-[11px] font-normal text-gold-400">（你）</span>
                </div>
                <div className="text-[11px] text-white/50">{self.isHost ? '房主' : self.isReady ? '已准备' : '未准备'}</div>
              </div>
              {self.isHost ? (
                <span className="chip border-gold-400/40 text-gold-400">房主</span>
              ) : (
                <span className={`chip ${self.isReady ? 'text-emerald-300' : 'text-white/50'}`}>{self.isReady ? '✓ 已准备' : '未准备'}</span>
              )}
            </li>
          )}
          {others.map((p) => (
            <li key={p.id} data-testid="player-row" className="flex items-center gap-3 rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2">
              <Avatar nickname={p.nickname} size={38} offline={p.status === 'offline'} />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-white">
                  <span className="truncate">{p.nickname}</span>
                  {p.isBot && <span className="shrink-0 whitespace-nowrap rounded-full bg-indigo-500/25 px-1.5 py-[1px] text-[10px] font-semibold text-sky-200">{BOT_LEVEL_LABEL[p.botLevel ?? 'normal']}</span>}
                </div>
                <div className="text-[11px] text-white/50">{p.isBot ? '随时可以开局' : p.status === 'offline' ? '断线中…' : p.isHost ? '房主' : p.isReady ? '已准备' : '未准备'}</div>
              </div>
              {p.isHost ? (
                <span className="chip border-gold-400/40 text-gold-400">房主</span>
              ) : (
                <span className={`chip ${p.isReady || p.isBot ? 'text-emerald-300' : 'text-white/45'}`}>{p.isReady || p.isBot ? '✓ 已准备' : '未准备'}</span>
              )}
              {isHost && !p.isHost && (
                <button type="button" className="btn-ghost px-2 py-1 text-xs text-red-300/80" onClick={() => void call('room:kick', { playerId: p.id })}>
                  移出
                </button>
              )}
            </li>
          ))}
        </ul>
        {isHost && (
          <div className="mt-3 border-t border-white/8 pt-3" data-testid="add-bot-panel">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-white/80">添加电脑玩家</span>
              <span className="text-[11px] text-white/40">人不够？拉几个电脑一起玩</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {((llm ? ['easy', 'normal', 'hard', 'ai'] : ['easy', 'normal', 'hard']) as BotLevel[]).map((level) => (
                <button
                  key={level}
                  type="button"
                  className={`bot-level ${level === 'ai' ? 'bot-level-ai col-span-3' : ''}`}
                  data-testid={`add-bot-${level}`}
                  disabled={adding || full}
                  onClick={async () => {
                    setAdding(true);
                    await addBot(level);
                    setAdding(false);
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

      <section className="panel p-4">
        <button type="button" className="flex w-full items-center justify-between" onClick={() => setShowConfig((v) => !v)} data-testid="toggle-config">
          <h2 className="text-sm font-semibold text-white">游戏配置</h2>
          <span className="text-xs text-white/50">{showConfig ? '收起 ▲' : isHost ? '展开修改 ▼' : '查看 ▼'}</span>
        </button>
        <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
          {GAME_MODULE.configSummary(room.config, room.players.length)
            .split(' · ')
            .map((t) => (
              <span key={t} className="chip">
                {t}
              </span>
            ))}
        </div>
        {showConfig && (
          <div className="mt-4 animate-fade-in border-t border-white/8 pt-4">
            <GAME_MODULE.ConfigPanel config={room.config} players={room.players.length} disabled={!isHost} set={(patch) => void call('room:config', { config: patch })} />
            {!isHost && <p className="mt-2 text-xs text-white/50">只有房主可以修改游戏配置。</p>}
          </div>
        )}
      </section>

      <footer className="room-actions sticky bottom-0 z-30 mt-auto space-y-2 rounded-2xl border border-white/10 bg-ink-900/85 p-3 shadow-[0_-8px_30px_-12px_rgba(0,0,0,0.7)] backdrop-blur">
        {block && <p className="text-center text-[11px] text-amber-200/80">{block}</p>}
        <div className="flex gap-2">
          <button type="button" className="btn-secondary btn-touch" data-testid="leave-room" onClick={() => (isHost && room.players.length > 1 ? setConfirmLeave(true) : void leave())}>
            退出房间
          </button>
          {isHost ? (
            <button type="button" data-testid="start" className="btn-primary btn-touch flex-1" disabled={Boolean(block)} onClick={() => void call('room:start')}>
              开始游戏
            </button>
          ) : (
            <button type="button" data-testid="ready" className={`btn-touch flex-1 ${self?.isReady ? 'btn-secondary' : 'btn-primary'}`} onClick={() => void call('room:ready', { ready: !self?.isReady })}>
              {self?.isReady ? '取消准备' : '准备'}
            </button>
          )}
        </div>
      </footer>

      <Sheet open={confirmLeave} onClose={() => setConfirmLeave(false)} title="退出并解散房间？">
        <p className="mb-4 text-sm text-white/70">你是房主，退出后房间会立即解散，其他玩家都会被请出。</p>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-secondary" onClick={() => setConfirmLeave(false)}>
            取消
          </button>
          <button className="btn-danger" onClick={() => void leave()} data-testid="confirm-leave">
            解散并退出
          </button>
        </div>
      </Sheet>
    </div>
  );
}
