/** bell：接入统一框架的全部内容（构建时由 @game 别名指向当前游戏的这个文件，别的游戏不会被打进包里） */
import type { BellView } from '@pt/shared';
import { BellCenter, BellDock, bellSeatExtra, bellSeatInfo, bellStatus } from './BellTable';
import { BELL_TUTORIAL } from './tutorial';
import { Seg, type ConfigPanelProps, type GameModule } from '../types';

function BellConfigPanel({ config, set, disabled }: ConfigPanelProps) {
  return (
    <div className="space-y-3">
      <Seg label="时间上限（到时牌最多的人赢）" value={config.minutes} disabled={disabled} onChange={(v) => set({ minutes: v })} options={[6, 10, 15].map((m) => ({ label: `${m} 分钟`, value: m }))} />
      <Seg label="每次翻牌时限" value={config.flipSeconds} disabled={disabled} onChange={(v) => set({ flipSeconds: v })} options={[3, 4, 6].map((s) => ({ label: `${s}s`, value: s }))} />
      <Seg label="🧑‍🍳 老板盯着（陷阱牌）" value={config.boss} disabled={disabled} onChange={(v) => set({ boss: v })} options={[{ label: '加入', value: true }, { label: '不加', value: false }]} />
    </div>
  );
}

export const MODULE: GameModule = {
  logo: 'SNAP',
  lobbyHint: '按入座顺序轮流翻牌 · 谁都能抢铃',
  seatInfo: bellSeatInfo,
  seatExtra: bellSeatExtra,
  Center: BellCenter,
  Dock: BellDock,
  status: bellStatus,
  ConfigPanel: BellConfigPanel,
  tutorial: BELL_TUTORIAL,
  configSummary: (c) => `${c.minutes} 分钟 · 翻牌 ${c.flipSeconds}s${c.boss ? ' · 老板盯着' : ''}`,
  results: (raw) => {
    const v = raw as BellView;
    return {
      winnerId: v.winnerId,
      rows: v.standings.map((id) => {
        const seat = v.seats.find((s) => s.id === id)!;
        const st = v.stats[id];
        return { id, detail: seat.left ? '中途离开' : `${seat.pile + seat.faceUpCount} 张 · 拍中 ${st?.wins ?? 0} · 拍错 ${st?.wrong ?? 0}` };
      }),
    };
  },
  roundLabel: () => '',
};
