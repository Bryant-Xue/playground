/** pig：接入统一框架的全部内容（构建时由 @game 别名指向当前游戏的这个文件，别的游戏不会被打进包里） */
import { autoTarget, type PigView } from '@pt/shared';
import { PigCenter, PigDock, pigSeatInfo, pigStatus } from './PigTable';
import { PIG_TUTORIAL } from './tutorial';
import { Seg, type ConfigPanelProps, type GameModule } from '../types';

function PigConfigPanel({ config, set, disabled, players }: ConfigPanelProps) {
  return (
    <div className="space-y-3">
      <Seg
        label="目标分"
        hint={config.target === 0 ? `按人数自动：${autoTarget(Math.max(2, players))} 分` : undefined}
        value={config.target}
        disabled={disabled}
        onChange={(v) => set({ target: v })}
        options={[
          { label: '自动', value: 0 },
          { label: '50', value: 50 },
          { label: '75', value: 75 },
          { label: '100', value: 100 },
        ]}
      />
      <Seg label="骰子" value={config.dice} disabled={disabled} onChange={(v) => set({ dice: v })} options={[{ label: '单骰（经典）', value: 1 }, { label: '双骰（刺激）', value: 2 }]} />
      <Seg label="每步思考时间" value={config.turnSeconds} disabled={disabled} onChange={(v) => set({ turnSeconds: v })} options={[10, 15, 20, 30].map((s) => ({ label: `${s}s`, value: s }))} />
    </div>
  );
}

export const MODULE: GameModule = {
  logo: 'PIG DICE',
  lobbyHint: '按入座顺序顺时针掷骰',
  seatInfo: pigSeatInfo,
  Center: PigCenter,
  Dock: PigDock,
  status: pigStatus,
  ConfigPanel: PigConfigPanel,
  tutorial: PIG_TUTORIAL,
  configSummary: (c, n) => `目标 ${c.target === 0 ? autoTarget(Math.max(2, n)) : c.target} 分 · ${c.dice === 2 ? '双骰' : '单骰'} · ${c.turnSeconds}s/步`,
  results: (raw) => {
    const v = raw as PigView;
    return {
      winnerId: v.winnerId,
      rows: v.standings.map((id) => {
        const seat = v.seats.find((s) => s.id === id)!;
        const st = v.stats[id];
        return { id, detail: seat.left ? '中途离开' : `${seat.score} 分 · 爆了 ${st?.busts ?? 0} 次 · 单回合最高 ${st?.best ?? 0}` };
      }),
    };
  },
  roundLabel: (raw) => `第 ${(raw as PigView).turnNo} 回合`,
};
